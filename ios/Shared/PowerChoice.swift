import Foundation

/// Jämför laddeffekter i kortet om effektavgift: vad den valda effekten kostar i månaden och vilken som är billigast.
/// Samma regler som renderEffekt i sajtens app.js.
struct PowerChoice {
    /// Ett förslag: den billigaste tiden med en viss effekt, eller från kl. 22 när nattens priser saknas.
    struct Option: Equatable {
        let power: Double
        /// Effekten som ställs in, och strömmen i ampere.
        var box: Double?
        var amps: Int?
        var fee = 0.0
        var run: Run?
        /// Elkostnaden för en laddning.
        var cost = 0.0
        /// Laddningen hinner inte klart med den här effekten.
        var missing = false
        /// Den valda effekten kl. 17 mot den rekommenderade tiden, i stället för en annan effekt.
        var evening = false
    }
    let fee: PowerFee
    let chosen, best: Option
    /// Det som går att svepa mellan, den högsta effekten först.
    let pages: [Option]
    /// Sidan som visas först.
    let first: Int
    /// Högsta effekten som bilen, laddboxen och säkringen klarar.
    let highest: Double
    /// Effektavgiften när man börjar kl. 17.
    let evening: Double
    let passes: Double
    /// Den andra laddaren som bilen kan ha: avgiften och laddtiden med den.
    let other: (kw: Double, fee: Double, hours: Double)?
    /// Valen som kortet är räknat på.
    let settings: Settings
    private let charge: Charge
    private let ready: Ready?

    /// Effekten som krävs för att hinna med månadens körsträcka även om bilen laddar dygnet runt.
    var needed: Double { passes * charge.energy / 720 }
    func enough(_ power: Double) -> Bool { power >= needed - 0.01 }
    func hours(_ o: Option) -> Double { charge.energy / o.power }

    /// Så mycket mindre kostar en annan effekt än den valda, effektavgift och el för sig i kr per månad.
    func saving(_ o: Option) -> (fee: Double, power: Double) {
        o.missing ? (0, 0) : (chosen.fee.rounded() - o.fee.rounded(), chosen.run != nil && o.run != nil ? passes * (chosen.cost - o.cost) : 0)
    }
    /// Bilen blir klar först efter morgonen.
    func late(_ o: Option) -> Bool {
        guard ready == nil, let a = chosen.run, let b = o.run else { return false }
        return b.end > Self.morning(after: a.end).addingTimeInterval(1)
    }
    /// Husets och bilens högsta last under en timme.
    func top(_ o: Option) -> Double {
        o.run.map { fee.hours(from: $0.start, to: $0.end, charge.with(power: o.power).draw).map(\.load).max() ?? 0 } ?? 0
    }
    /// Ökningen på var och en av de två fakturorna när laddningen går över månadsskiftet.
    func invoices(_ o: Option) -> (Double, Double)? {
        guard !fee.next.isEmpty, let r = o.run else { return nil }
        let draw = charge.with(power: o.power).draw
        let a = fee.increase(from: r.start, to: r.end, draw, invoice: 0), b = fee.increase(from: r.start, to: r.end, draw, invoice: 1)
        return a >= 0.5 && b >= 0.5 ? (a, b) : nil
    }
    /// Skillnaden om man bara laddar en gång i månaden. Över noll är den valda effekten billigast.
    func once(_ o: Option) -> Double? {
        guard passes > 1.05, let a = chosen.run, let b = o.run else { return nil }
        func total(_ x: Option, _ r: Run) -> Double { x.cost + fee.increase(from: r.start, to: r.end, charge.with(power: x.power).draw, passes: 1) }
        return total(o, b) - total(chosen, a)
    }

    /// Nästa gång klockan är sju.
    static func morning(after end: Date) -> Date {
        var t = end.ceiled(to: 3600)
        for _ in 0..<25 { if HourInfo.at(t).h == 7 { return t }; t.addTimeInterval(3600) }
        return end
    }

    private static let three = [(6, 4.1), (8, 5.5), (10, 6.9), (13, 9.0), (16, 11.0)], one = [(16, 3.7), (20, 4.6), (25, 5.8), (32, 7.4)]
    static let two = [(6, 2.8), (8, 3.7), (10, 4.6), (13, 6.0), (16, 7.4)]
    private static func amps(_ r: ClosedRange<Int>, _ kw: Double) -> [(Int, Double)] { r.map { ($0, (Double($0) * kw * 10).rounded() / 10) } }
    /// Effekterna att välja mellan. all: alla hela ampere, för sökningen efter den billigaste.
    static func steps(_ s: Settings, _ car: Car, all: Bool) -> [(Int, Double)] {
        let c = s.version(car), phases = Charge.phases(box: s.kw, car: c, own: s.ownPower)
        if c.fas == 2 && phases == 2 { return (all ? amps(6...16, 0.46) : two).map { ($0.0, min($0.1, c.ac ?? $0.1)) } }
        if c.fas != nil { return all ? amps(16...32, 0.23) : one }
        if phases == 1 { return all ? [(16, 3.7)] : [(10, 2.3), (16, 3.7), (32, 7.4)] }
        return all ? amps(6...16, 0.69) : three
    }
    /// Väljs effekten som Egen effekt, eller finns den som laddbox?
    static func own(_ box: Double, _ s: Settings, _ car: Car) -> Bool {
        let c = s.version(car)
        return s.altCharger == car.id && s.ownPower || c.fas == 2 && Charge.phases(box: s.kw, car: c, own: s.ownPower) == 2 || ![2.3, 3.7, 7.4, 11].contains(box)
    }

    /// price: kr/kWh med avgifter för den som har samma pris dygnet runt, annars nil.
    init?(_ s: Settings, car: Car, plan: Plan, prices: Prices, price: Double?, previous: Double? = nil, now: Date) {
        guard s.houseTooHigh == nil, let fee = plan.charge.fee else { return nil }
        let c = plan.charge, version = s.version(car), slots = plan.slots, energy = c.energy, ready = plan.ready, late = plan.late
        let last = slots.last?.end ?? now, unsure = !prices.hasTomorrow && !(ready.map { $0.late || $0.at <= last } ?? false)
        (self.fee, settings, charge, self.ready, passes) = (fee, s, c, ready, c.passes)

        func option(_ power: Double, shown: Bool = false) -> Option? {
            let same = power == c.power, x = same ? c : c.with(power: power)
            if !unsure {
                if let r = same ? plan.best : x.cheapest(slots, now: now, deadline: plan.deadline) {
                    return Option(power: power, fee: r.fee, run: r, cost: price.map { energy * $0 + r.extra } ?? r.cost)
                }
                if !same { return nil }
            }
            // Hinner den inte från kl. 22?
            if power < c.power && (ready != nil || !shown) && energy / power > Double(((ready.map { Day.hour($0.at) } ?? 7) + 2) % 24) { return nil }
            return Option(power: power, fee: fee.increase(startingAt: 22, energy: energy, x.draw))
        }
        let needed = c.passes * energy / 720
        func enough(_ power: Double) -> Bool { power >= needed - 0.01 }
        func month(_ o: Option) -> Double { o.fee + c.passes * o.cost }
        /// Effekten som bilen får av en inställning, med huvudsäkringen inräknad. nil när bilen inte klarar den.
        func power(_ box: Double) -> (car: Double, fused: Double) {
            let own = Self.own(box, s, car), kw = Charge.power(box: box, car: version, own: own)
            guard let fuse = s.fuse else { return (kw, kw) }
            return (kw, min(kw, Double(Charge.phases(box: box, car: version, own: own)) * max(0.23, fuse * 0.23 - s.house.night / 3)))
        }
        guard let chosen = option(c.power) else { return nil }
        var best = chosen, highest = c.power
        if !late {
            for (amps, box) in Self.steps(s, car, all: true).reversed() {
                let p = power(box)
                highest = max(highest, p.fused)
                guard abs(p.fused - c.power) > 0.05, p.fused < c.power || amps <= 16, abs(p.car - box) < 0.05, p.fused > box - 0.5, var o = option(p.fused) else { continue }
                o.box = box; o.amps = amps
                // En lägre effekt föreslås bara när bilen blir klar till morgonen.
                if o.power < c.power, ready == nil, let a = o.run, let b = chosen.run, a.end > Self.morning(after: b.end).addingTimeInterval(1) { continue }
                if (o.run == nil) == (chosen.run == nil) || !enough(chosen.power), enough(o.power), !enough(best.power) || month(o) < month(best) - 10 { best = o }
            }
        }
        var pages: [Option] = []
        let better = best != chosen
        if !late {
            func add(_ p: Double, _ box: Double?, _ amps: Int?) {
                guard !pages.contains(where: { abs($0.power - p) < 0.05 }) else { return }
                var o = option(p, shown: true) ?? Option(power: p, missing: true)
                o.box = box; o.amps = amps
                pages.append(o)
            }
            for (amps, box) in Self.steps(s, car, all: false) {
                let p = power(box)
                if abs(p.car - box) < 0.05 && p.fused > box - 0.5 && abs(p.fused - c.power) > 0.05 { add(p.fused, box, amps) }
            }
            if better { add(best.power, best.box, best.amps) }
            if let previous, abs(previous - c.power) > 0.05 { add(previous, nil, nil) }
            if !better && !pages.isEmpty { var o = chosen; o.evening = true; pages.append(o) }
            pages.sort { $0.power > $1.power }
        }
        (self.chosen, self.best, self.highest, self.pages) = (chosen, best, highest, pages)
        first = pages.firstIndex { p in previous.map { abs(p.power - $0) < 0.05 } ?? false } ?? pages.firstIndex { abs($0.power - best.power) < 0.05 } ?? 0
        evening = fee.increase(startingAt: 17, energy: energy, c.draw)

        // Bilen kan ha en annan laddare än den vanliga, och då blir avgiften en annan.
        if let alt = version.acAlt, let two = version.withAltCharger, !late {
            let box = s.kw, kw = alt > 7.4 ? (box <= 7.4 ? 0 : min(box, alt)) : min(box == 11 ? 3.7 : box == 22 ? 7.4 : box, alt)
            var x = s
            (x.ownPower, x.ownKw, x.altCharger) = (true, kw, car.id)
            let most = s.fuse.map { ($0 * Double(two.fas ?? 3) * 2.3).rounded() / 10 } ?? 400
            var d = Charge(car: car, settings: x, now: now)
            d.flat = c.flat
            if kw > 0, kw <= most, abs(d.power - c.power) > 0.05 {
                let r = unsure ? nil : d.cheapest(slots, now: now, deadline: plan.deadline)
                other = (alt, (r?.fee ?? fee.increase(startingAt: 22, energy: energy, d.draw)).rounded(), r?.hours ?? energy / d.power)
            } else { other = nil }
        } else { other = nil }
    }
}

extension Settings {
    /// Väljer en effekt från kortet om effektavgift.
    mutating func choosePower(_ box: Double, car: Car) {
        if PowerChoice.own(box, self, car) || !allowedBoxes.contains(box) { ownPower = true; ownKw = box } else { ownPower = false; self.box = box }
    }
    /// Byter till bilens andra laddare med samma laddbox, eller tillbaka till den vanliga.
    mutating func useAltCharger(_ on: Bool, car: Car) {
        guard let alt = car.acAlt else { return }
        if on {
            ownKw = alt > 7.4 ? min(max(kw, 11), alt) : min(kw == 11 ? 3.7 : kw == 22 ? 7.4 : kw, alt)
            ownPower = true
            altCharger = car.id
        } else {
            ownPower = false
            altCharger = nil
        }
    }
}
