import ActivityKit
import Foundation

/// En laddning som man själv har sagt till om. Allt är uträknat: appen är inte kopplad till bilen eller laddboxen.
struct ChargeSession: Codable, Equatable, Identifiable {
    /// Kostnaden hittills vid en tidpunkt. Däremellan ökar den i jämn takt.
    struct Mark: Codable, Equatable { let time: Date; let cost: Double }

    var id = UUID()
    let car: String
    let start: Date
    private(set) var end: Date
    let from: Double
    private(set) var to: Double
    /// kWh från elnätet och kW.
    private(set) var energy: Double
    let power: Double
    let fees: Double
    /// Nätavgiften som beror på tiden.
    private(set) var extra: GridExtra?
    let area: Area
    /// Hela priset i kr/kWh med månadspris eller fast pris. nil = kvartspris.
    let flat: Double?
    private(set) var marks: [Mark]
    /// Priserna räcker hela laddningen. Annars är slutet räknat på snittet av de kända priserna.
    private(set) var complete: Bool
    /// kWh från elnätet per mil. Saknas i laddningar från äldre versioner.
    private(set) var perMil: Double?
    /// Man har sagt att antalet kWh stämmer.
    var checked: Bool?

    init?(charge c: Charge, settings s: Settings, area: Area, start: Date, slots: [Slot], flat: Double?) {
        guard c.energy > 0, c.power > 0 else { return nil }
        car = c.car.isCustom ? "Din bil" : c.car.name
        self.start = start
        end = c.draw.end(c.energy, from: start)
        from = s.from; to = s.to; energy = c.energy; power = c.power; fees = c.fees; extra = c.extra; self.area = area; self.flat = flat; perMil = c.gridPerMil
        guard let m = Self.marks(energy: c.energy, power: c.power, fees: c.fees, extra: c.extra, flat: flat, start: start, slots: slots) else { return nil }
        (marks, complete) = m
    }

    var cost: Double { marks.last?.cost ?? 0 }
    func part(_ now: Date) -> Double { min(1, max(0, now.timeIntervalSince(start) / max(1, end.timeIntervalSince(start)))) }
    func level(_ now: Date) -> Double { from + (to - from) * part(now) }
    func cost(_ now: Date) -> Double {
        guard let i = marks.firstIndex(where: { $0.time >= now }) else { return cost }
        guard i > 0 else { return 0 }
        let a = marks[i - 1], b = marks[i]
        return a.cost + (b.cost - a.cost) * now.timeIntervalSince(a.time) / max(0.001, b.time.timeIntervalSince(a.time))
    }

    static func marks(energy: Double, power: Double, fees: Double, extra: GridExtra?, flat: Double?, start: Date, slots: [Slot]) -> ([Mark], Bool)? {
        let draw = Draw(power: power)
        if let flat { return ([Mark(time: start, cost: 0), Mark(time: draw.end(energy, from: start), cost: energy * flat)], true) }
        func price(_ s: Slot) -> Double { s.spot * 1.25 + fees / 100 + (extra?.kr(s) ?? 0) }
        var left = energy, t = start, cost = 0.0, out = [Mark(time: start, cost: 0)]
        let known = slots.filter { $0.end > start }
        for slot in known {
            if slot.start.timeIntervalSince(t) > 1 { break } // lucka i priserna
            let from = max(t, slot.start), e = min(left, slot.end.timeIntervalSince(from) / 3600 * power)
            cost += e * price(slot); left -= e
            t = left <= 1e-9 ? from.addingTimeInterval(e / power * 3600) : slot.end
            out.append(Mark(time: t, cost: cost))
            if left <= 1e-9 { return (out, true) }
        }
        guard out.count > 1 else { return nil }
        let mean = known.map(price).reduce(0, +) / Double(known.count)
        out.append(Mark(time: draw.end(left, from: t), cost: cost + left * mean))
        return (out, false)
    }

    /// Räknar om slutet när morgondagens priser har kommit.
    mutating func update(_ slots: [Slot]) {
        guard !complete, let first = slots.first, first.start <= start,
              let m = Self.marks(energy: energy, power: power, fees: fees, extra: extra, flat: flat, start: start, slots: slots) else { return }
        (marks, complete) = m
    }

    /// Avslutad i förtid: bara det som hann laddas räknas.
    func stopped(at now: Date) -> ChargeSession {
        guard now < end else { return self }
        var s = self
        s.to = level(now); s.energy = energy * part(now); s.end = now
        s.marks = marks.filter { $0.time < now } + [Mark(time: now, cost: cost(now))]
        return s
    }

    /// Laddningen som den blev, för statistiken.
    var entry: ChargeInput {
        ChargeInput(id: id, car: car, start: start, end: end, energy: energy,
                    terms: ChargeTerms(area: area, fees: fees, extra: extra, flat: flat, perMil: perMil), checked: checked == true)
    }
    var evening: Date { entry.evening }
    var days: [Date] { entry.days }
    /// Den färdiga raden i listan, eller nil om priserna inte räcker.
    func record(_ slots: [Slot]) -> ChargeRecord? { entry.record(slots) }
}

/// En avslutad laddning.
struct ChargeRecord: Codable, Equatable, Identifiable {
    let id: UUID
    let car: String
    let start: Date
    let end: Date
    let energy: Double
    let cost: Double
    /// Jämfört med samma laddning från kl. 17. nil med månadspris och fast pris.
    let saved: Double?
    /// Det som priset räknades med. Saknas i laddningar från äldre versioner.
    var terms: ChargeTerms?
    /// Man har själv kontrollerat antalet kWh.
    var checked: Bool?
}

/// Allt om laddningarna, som bara finns i telefonen.
struct ChargeLog: Codable, Equatable {
    var session: ChargeSession?
    var records: [ChargeRecord] = []
    /// Avslutade laddningar som väntar på elpriser.
    var pending: [ChargeSession] = []

    static func load() -> ChargeLog {
        Settings.store.data(forKey: "charging").flatMap { try? JSONDecoder().decode(ChargeLog.self, from: $0) } ?? ChargeLog()
    }
    func save() { if let data = try? JSONEncoder().encode(self) { Settings.store.set(data, forKey: "charging") } }
}

/// Laddningen på låsskärmen och i Dynamic Island. Tiden och stapeln räknas av telefonen själv, utan server.
struct ChargeAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable { var cost: Double }
    let car: String
    let start: Date
    let end: Date
    let from: Double
    let to: Double
    /// Laddningen börjar senare, till exempel med schemat i bilen.
    let later: Bool
}
