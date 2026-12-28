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
    /// Det som jämförs när tiden väljs: kostnaden och passets del av effektavgiften.
    var rank: Double = 0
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
    private(set) var power: Double
    /// Huvudsäkringen, inte bilen eller laddboxen, sätter gränsen för effekten.
    private(set) var fuseLimits = false
    let fees: Double
    /// kWh från elnätet per mil.
    let gridPerMil: Double
    /// Effektavgiften när den räknas med och gäller så här års, och hur många laddningar i månaden den delas på.
    private(set) var fee: PowerFee?
    private(set) var passes = 1.0

    init(car: Car, box: Double, own: Bool = false, fees: Double, losses: Bool = true, winter: Winter, from: Double, to: Double) {
        let loss = losses ? winter.loss : 1
        self.car = car
        self.fees = fees
        power = Self.power(box: box, car: car, own: own)
        energy = car.kwh * max(0, to - from) / 100 / loss
        gridPerMil = car.mil * winter.use(car) / loss
    }
    init(car: Car, settings s: Settings, now: Date) {
        self.init(car: car, box: s.kw, own: s.ownPower, fees: s.fees, losses: s.losses, winter: s.winter, from: s.from, to: s.to)
        // Huset, med nattens last jämnt på tre faser, delar säkringen med bilen. Samma regel som sakradEffekt i app.js.
        if let fuse = s.activeFuse {
            let limit = Double(Self.phases(box: s.kw, car: car, own: s.ownPower)) * (fuse * 0.23 - PowerFee.house(0) / 3)
            fuseLimits = limit < power - 0.05
            power = min(power, limit)
        }
        // Räknas snittet av tre timmar höjer en enda laddning det med en tredjedel, och utan körsträcka blir det ingen avgift alls.
        if var f = PowerFee(s, now: now), f.applies, energy > 0, s.monthMil > 0 {
            passes = s.monthMil * gridPerMil / energy
            f.share = min(1, passes / Double(max(1, f.peaks)))
            fee = f
        }
    }
    var hours: Double { energy / power }

    static func power(box: Double, car: Car, own: Bool = false) -> Double {
        guard let ac = car.ac else { return box }
        if own, let alt = car.acAlt, abs(box - alt) < 0.05 { return box }
        if car.fas == 1 { return min(box == 11 ? 3.7 : box == 22 ? 7.4 : box, ac) }
        if car.fas == 2 && box <= 7.4 { return min(box, car.enfas ?? ac / 2) }
        return min(box, ac)
    }

    static func phases(box: Double, car: Car, own: Bool) -> Int {
        if own, let alt = car.acAlt, abs(box - alt) < 0.05 { return alt > 7.4 ? 3 : 1 }
        if box == 2.3 || box == 3.7 || (box == 7.4 && !own) || car.fas == 1 { return 1 }
        return car.fas == 2 ? (box <= 7.4 ? 1 : 2) : 3
    }

    func price(_ spot: Double) -> Double { spot * 1.25 + fees / 100 }

    /// En laddning som startar vid start, eller nil om priserna inte räcker hela vägen.
    func run(_ slots: [Slot], at start: Date) -> Run? {
        var left = energy, t = start, cost = 0.0
        for slot in slots where slot.end > t {
            let from = max(t, slot.start)
            if from.timeIntervalSince(t) > 1 { return nil } // lucka i priserna
            let e = min(left, slot.end.timeIntervalSince(from) / 3600 * power)
            cost += e * price(slot.spot)
            left -= e
            if left <= 1e-9 {
                let end = from.addingTimeInterval(e / power * 3600), extra = fee?.increase(from: start, to: end, power: power) ?? 0
                return Run(cost: cost, start: start, end: end, fee: extra, rank: cost + extra / passes)
            }
            t = slot.end
        }
        return nil
    }

    /// Det billigaste passet: nu, vid början av en prisperiod eller så att det slutar när en period tar slut.
    func cheapest(_ slots: [Slot], now: Date) -> Run? {
        func best(_ starts: [Date], _ first: Run?) -> Run? {
            starts.reduce(first) { best, start in
                guard start > now, let r = run(slots, at: start) else { return best }
                return best == nil || r.rank < best!.rank - 1e-9 ? r : best
            }
        }
        let whole = best(slots.map(\.start), run(slots, at: now))
        let ending = best(slots.map { $0.end.addingTimeInterval(-hours * 3600).floored(to: 60) }, nil)
        guard let ending else { return whole }
        guard let whole else { return ending }
        return ending.rank < whole.rank - 0.1 ? ending : whole
    }

    func span(_ slots: [Slot], now: Date, best: Run?) -> Span? {
        guard let best else { return nil }
        let step = 300.0, quarter = 900.0, length = best.end.timeIntervalSince(best.start), b0 = best.start
        let limit = best.cost + max(0.03 * energy, abs(best.cost) * 0.03)
        func ok(_ t: Date) -> Bool {
            guard t >= now, let r = run(slots, at: t) else { return false }
            return r.cost <= limit + 1e-9 && r.fee <= best.fee + 1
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

extension Date {
    func floored(to s: Double) -> Date { Date(timeIntervalSince1970: ((timeIntervalSince1970 / s) + 1e-7).rounded(.down) * s) }
    func ceiled(to s: Double) -> Date { Date(timeIntervalSince1970: ((timeIntervalSince1970 / s) - 1e-7).rounded(.up) * s) }
}
