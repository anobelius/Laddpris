import Foundation

/// Ett kvarts- eller timpris på elbörsen, kr/kWh utan moms.
struct Slot: Codable, Equatable {
    let start: Date
    let end: Date
    let spot: Double
    /// Elpriset med moms, i öre/kWh. Utan nätavgift och skatt.
    var ore: Double { spot * 125 }
}

struct Run: Equatable {
    let cost: Double
    let start: Date
    let end: Date
    /// Så mycket ökar passet månadens effektavgift, i kr.
    var fee: Double = 0
    /// Den del av cost som beror på när man laddar även med samma elpris dygnet runt, i kr. Se GridExtra.
    var extra: Double = 0
    /// Effektnivån i avtalet som passet behöver.
    var level: Double = 0
    /// Det som jämförs när tiden väljs: kostnaden och passets del av effektavgiften.
    var rank: Double = 0
    var hours: Double { end.timeIntervalSince(start) / 3600 }
}

/// Hela tiden runt det billigaste passet då det är nästan lika billigt att ladda.
struct Span: Equatable {
    let start: Date
    let end: Date
    /// Senaste starten som fortfarande blir klar i tid.
    let latest: Date
    /// Så mycket dyrare det blir som mest, i kr.
    let extra: Double
}

/// Uträkningarna är samma som i sajtens app.js (carPower, simulate, cheapestRun och cheapSpan).
/// Testet FacitTests jämför dem med sajtens egna svar.
struct Charge {
    let car: Car
    let energy: Double
    private(set) var draw: Draw
    var power: Double { draw.power }
    /// Så mycket klarar bilen och laddboxen utan huvudsäkringen.
    private(set) var unfused: Double
    /// Huvudsäkringen, inte bilen eller laddboxen, sätter gränsen för effekten.
    var fuseLimits: Bool { power < unfused - 0.05 }
    /// Det som säkringen lämnar till bilen när huset drar som mest. nil när laddningen inte behöver sänkas.
    var squeezed: Double? { draw.byHour.flatMap { full ? nil : $0[12] } }
    /// Huset tar hela säkringen, även på natten.
    private(set) var full = false
    let phases: Int
    let fees: Double
    /// kWh från elnätet per mil.
    let gridPerMil: Double
    /// Effektavgiften när den räknas med och gäller så här års, och hur många laddningar i månaden den delas på.
    private(set) var fee: PowerFee?
    private(set) var passes = 1.0
    /// Fast pris eller månadspris: elen är lika dyr hela dygnet och bara nätavgiften skiljer tiderna åt.
    var flat = false
    /// Nätavgiften som beror på tiden.
    private(set) var extra: GridExtra?
    /// Det som säkringen lämnar till bilen varje timme.
    private var free: [Double]?

    init(car: Car, box: Double, own: Bool = false, fees: Double, losses: Bool = true, winter: Winter, from: Double, to: Double) {
        let loss = losses ? winter.loss : 1
        self.car = car
        self.fees = fees
        phases = Self.phases(box: box, car: car, own: own)
        unfused = Self.power(box: box, car: car, own: own)
        draw = Draw(power: unfused)
        energy = car.kwh * max(0, to - from) / 100 / loss
        gridPerMil = car.mil * winter.use(car) / loss
    }
    init(car: Car, settings s: Settings, now: Date) {
        self.init(car: s.version(car), box: s.kw, own: s.ownPower, fees: s.fees(at: now), losses: s.losses, winter: s.winter, from: s.from, to: s.to)
        // Huset och uppvärmningen, jämnt på tre faser, delar säkringen med bilen. Samma regel som sattEffekt i app.js.
        if let fuse = s.fuse {
            let house = s.house, f = Double(phases), hours = (0..<24).map { f * max(0, fuse * 0.23 - house.load($0) / 3) }
            free = hours
            full = hours[0] < 0.05
            set(min(unfused, f * max(0.23, fuse * 0.23 - house.night / 3)))
        }
        // Räknas snittet av tre dygn höjer en laddning på ett dygn det med en tredjedel, och utan körsträcka blir det ingen avgift alls.
        passes = energy > 0 ? s.monthMil * gridPerMil / energy : 0
        if var f = PowerFee(s, now: now) {
            extra = Network.find(s.network)?.hogTid.map { GridExtra(day: $0) }
            if f.applies, passes > 0 { f.passes = passes; fee = f }
        }
        if s.ownFees == nil, let g = s.grid(at: now), g.quarterly { extra = GridExtra(day: extra?.day, share: g.share / 100) }
    }
    private mutating func set(_ power: Double) {
        draw = Draw(power: power)
        if let free, free[12] < power - 0.01 { draw.byHour = free.map { min(power, $0) } }
    }
    /// Samma laddning med en annan effekt.
    func with(power: Double) -> Charge { var c = self; c.set(power); return c }

    var hours: Double { energy / power }

    static func power(box: Double, car: Car, own: Bool = false) -> Double {
        guard let ac = car.ac else { return box }
        if own, let alt = car.acAlt, abs(box - alt) < 0.05 { return box }
        if car.fas == 1 { return min(box == 11 ? 3.7 : box == 22 ? 7.4 : box, ac) }
        if car.fas == 2 && box <= 7.4 && !own { return min(box, car.enfas ?? ac / 2) }
        return min(box, ac)
    }

    /// Så många faser laddningen använder. Egen effekt är trefas, utom de effekter som en enfasbox ger. En tvåfasbil tar då två.
    static func phases(box: Double, car: Car, own: Bool) -> Int {
        if own, let alt = car.acAlt, abs(box - alt) < 0.05 { return alt > 7.4 ? 3 : 1 }
        if own && car.fas == 2 { return 2 }
        if box == 2.3 || box == 3.7 || (box == 7.4 && !own) || car.fas == 1 { return 1 }
        return car.fas == 2 ? (box <= 7.4 ? 1 : 2) : 3
    }

    func price(_ spot: Double) -> Double { spot * 1.25 + fees / 100 }

    /// En laddning som startar vid start, eller nil om priserna inte räcker hela vägen.
    func run(_ slots: [Slot], at start: Date) -> Run? {
        // Priserna ligger i tidsordning: hoppa direkt till det första som gäller.
        var low = 0, high = slots.count
        while low < high { let m = (low + high) / 2; if slots[m].end > start { high = m } else { low = m + 1 } }
        var left = energy, t = start, cost = 0.0, more = 0.0
        for slot in slots[low...] where slot.end > t {
            let from = max(t, slot.start)
            if from.timeIntervalSince(t) > 1 { return nil } // lucka i priserna
            let e = min(left, slot.end.timeIntervalSince(from) / 3600 * power)
            cost += e * price(slot.spot)
            if let extra { more += e * extra.kr(slot) }
            left -= e
            if left <= 1e-9 {
                let end = from.addingTimeInterval(e / power * 3600)
                let add = fee?.increase(from: start, to: end, draw) ?? 0, level = fee?.level(from: start, to: end, draw) ?? 0
                // En lägre effektnivå väljs om den kostar högst en krona mer per laddning.
                return Run(cost: cost + more, start: start, end: end, fee: add, extra: more, level: level,
                           rank: (flat ? more : cost + more) + add / (passes > 0 ? passes : 1) + level)
            }
            t = slot.end
        }
        return nil
    }

    /// Det billigaste passet: nu, vid början av en prisperiod eller så att det slutar när en period tar slut.
    /// deadline: bara pass som är klara till dess. onlyNow: när tiden inte räcker.
    func cheapest(_ slots: [Slot], now: Date, deadline: Date? = nil, onlyNow: Bool = false) -> Run? {
        func inTime(_ r: Run) -> Bool { deadline.map { r.end <= $0.addingTimeInterval(1) } ?? true }
        let first = run(slots, at: now).flatMap { inTime($0) ? $0 : nil }
        if onlyNow { return first }
        var best = first
        func test(_ start: Date) {
            guard start > now, let r = run(slots, at: start), inTime(r) else { return }
            if best == nil || r.rank < best!.rank - 1e-9 { best = r }
        }
        for s in slots { test(s.start) }
        let quarter = best, rest = hours.truncatingRemainder(dividingBy: 1)
        best = nil
        for end in slots.map(\.end) + (deadline.map { [$0] } ?? []) {
            test(draw.start(energy, until: end).floored(to: 60))
            // Effektavgiften räknas per hel timme: delas det som inte fyller en timme lika på den första och den sista blir toppen lägst.
            guard fee != nil, abs(end.timeIntervalSince(end.floored(to: 3600))) < 0.001 else { continue }
            test(end.addingTimeInterval(-rest * 1800).floored(to: 60))
            if hours < 3 { test(end.addingTimeInterval(-(1 + rest) * 1800).floored(to: 60)) }
        }
        if best == nil || quarter != nil && best!.rank >= quarter!.rank - 0.1 { best = quarter }
        // Med effektavgift kan den billigaste starten ligga på vilken minut som helst: sök vidare runt den bästa.
        if fee != nil, best != nil {
            for (reach, step) in [(60, 5), (4, 1)] {
                let before = best!, from = before.start.floored(to: 60)
                for m in stride(from: -reach, through: reach, by: step) { test(from.addingTimeInterval(Double(m) * 60)) }
                if best!.rank > before.rank - 0.1 { best = before }
            }
        }
        return best
    }

    /// Den dyraste starten på en hel timme bland priserna som finns. Som dyrasteStart i app.js.
    func dearest(_ slots: [Slot], now: Date) -> Run? {
        slots.lazy.filter { $0.start > now && $0.start == $0.start.floored(to: 3600) }.compactMap { run(slots, at: $0.start) }
            .reduce(nil) { a, b in a == nil || b.cost > a!.cost ? b : a }
    }

    func span(_ slots: [Slot], now: Date, best: Run?, deadline: Date? = nil) -> Span? {
        guard let best else { return nil }
        let step = 300.0, quarter = 900.0, length = best.end.timeIntervalSince(best.start), b0 = best.start
        let limit = best.cost + max(0.03 * energy, abs(best.cost) * 0.03)
        func ok(_ t: Date) -> Bool {
            guard t >= now, let r = run(slots, at: t) else { return false }
            return abs(r.end.timeIntervalSince(r.start) - length) < 60 && r.cost <= limit + 1e-9 && r.fee <= best.fee + 1 && r.level <= best.level
                && (deadline.map { r.end <= $0.addingTimeInterval(1) } ?? true)
        }
        var first = b0, last = b0
        var t = b0.ceiled(to: step).addingTimeInterval(-step)
        while ok(t) { first = t; t.addTimeInterval(-step) }
        if t < now && ok(now) { first = now }
        t = b0.floored(to: step).addingTimeInterval(step)
        while ok(t) { last = t; t.addTimeInterval(step) }
        var from = first, to = last.addingTimeInterval(length)
        if first > now && first.ceiled(to: quarter) <= b0 { from = first.ceiled(to: quarter) }
        if to.floored(to: quarter) >= b0.addingTimeInterval(length) { to = to.floored(to: quarter) }
        if to.timeIntervalSince(from) < length + 1800 { return nil }
        var worst = best.cost
        t = from
        while t <= to.addingTimeInterval(-length) {
            if let r = run(slots, at: t) { worst = max(worst, r.cost) }
            t.addTimeInterval(step)
        }
        return Span(start: from, end: to, latest: max(b0, to.addingTimeInterval(-length).floored(to: step)),
                    extra: max(0.5, ((worst - best.cost - 0.005) * 2).rounded(.up) / 2))
    }
}

/// Klar senast: nästa gång klockan visar den valda tiden. late: då hinner bilen inte. Samma som readyDeadline i app.js.
struct Ready: Equatable {
    let at: Date
    let late: Bool

    init?(_ minutes: Int?, charge: Charge, now: Date) {
        guard let minutes else { return nil }
        var t = Self.time(minutes, on: now)
        if t <= now { t = Self.time(minutes, on: Day.adding(1, to: now)) }
        at = t
        late = charge.draw.start(charge.energy, until: t) < now.addingTimeInterval(-1)
    }
    /// Klockslaget följer klockan när den ställs om. Finns tiden två gånger gäller den första.
    static func time(_ minutes: Int, on day: Date) -> Date {
        let t = Day.calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Day.start(day), matchingPolicy: .nextTime, repeatedTimePolicy: .first)
        return t ?? Day.start(day).addingTimeInterval(Double(minutes) * 60)
    }
    static func text(_ minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60, minutes % 60) }
}

/// Rådet med dina val: när det är billigast, och vad det kostar att ladda nu.
struct Plan {
    let charge: Charge
    let ready: Ready?
    let slots: [Slot]
    let nowRun, best: Run?
    let span: Span?
    var late: Bool { ready?.late ?? false }
    var deadline: Date? { late ? nil : ready?.at }

    init(car: Car, settings s: Settings, prices: Prices, now: Date) {
        var c = Charge(car: car, settings: s, now: now)
        c.flat = s.contract != .hour
        charge = c
        slots = prices.slots.filter { $0.end > now }
        ready = Ready(s.ready, charge: c, now: now)
        nowRun = c.run(slots, at: now)
        let late = ready?.late ?? false, end = late ? nil : ready?.at
        best = c.cheapest(slots, now: now, deadline: end, onlyNow: late)
        span = late || c.flat ? nil : c.span(slots, now: now, best: best, deadline: end)
    }
    /// Laddtiden i förslaget.
    var hours: Double { (best ?? nowRun)?.hours ?? charge.hours }

    /// Klartiden ligger före slutet på det billigaste passet: vad det kostar. nil när det inte spelar någon roll. Som klartidText i app.js.
    func readyCost(now: Date) -> String? {
        guard let ready, !ready.late, let best, !charge.flat, let free = charge.cheapest(slots, now: now), free.end > ready.at.addingTimeInterval(1) else { return nil }
        let el = best.cost - free.cost, fee = (best.fee - free.fee).rounded()
        if el + fee / (charge.passes > 0 ? charge.passes : 1) < 0.5 { return nil }
        var parts: [String] = []
        if abs(el) >= 0.5 { parts.append("laddningen ca \(Fmt.kr(abs(el))) \(el > 0 ? "dyrare" : "billigare")") }
        if abs(fee) >= 1 { parts.append("effektavgiften ca \(Fmt.num(abs(fee), 0))\u{a0}kr \(fee > 0 ? "högre" : "lägre") i månaden") }
        let when = free.start <= now.addingTimeInterval(1) ? "nu till kl.\u{a0}" + Fmt.last(free, now: now) : Fmt.run(free, now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")
        return "Billigast är \(when). Ska bilen vara klar kl.\u{a0}\(Day.clock(ready.at)) blir \(parts.joined(separator: " och "))."
    }
}

extension Date {
    func floored(to s: Double) -> Date { Date(timeIntervalSince1970: ((timeIntervalSince1970 / s) + 1e-7).rounded(.down) * s) }
    func ceiled(to s: Double) -> Date { Date(timeIntervalSince1970: ((timeIntervalSince1970 / s) - 1e-7).rounded(.up) * s) }
}
