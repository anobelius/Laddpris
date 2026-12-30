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
    /// Effekten per klockslag när huset tar en del av säkringen på dagen.
    private(set) var byHour: [Double]?
    private var draw: Draw { Draw(power: power, byHour: byHour) }
    let fees: Double
    let area: Area
    /// Hela priset i kr/kWh med månadspris eller fast pris. nil = kvartspris.
    let flat: Double?
    private(set) var marks: [Mark]
    /// Priserna räcker hela laddningen. Annars är slutet räknat på snittet av de kända priserna.
    private(set) var complete: Bool

    init?(charge c: Charge, settings s: Settings, area: Area, start: Date, slots: [Slot], flat: Double?) {
        guard c.energy > 0, c.power > 0 else { return nil }
        car = c.car.isCustom ? "Din bil" : c.car.name
        self.start = start
        end = c.draw.end(c.energy, from: start)
        from = s.from; to = s.to; energy = c.energy; power = c.power; byHour = c.draw.byHour; fees = c.fees; self.area = area; self.flat = flat
        guard let m = Self.marks(energy: c.energy, draw: c.draw, fees: c.fees, flat: flat, start: start, slots: slots) else { return nil }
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

    static func marks(energy: Double, draw: Draw, fees: Double, flat: Double?, start: Date, slots: [Slot]) -> ([Mark], Bool)? {
        if let flat { return ([Mark(time: start, cost: 0), Mark(time: draw.end(energy, from: start), cost: energy * flat)], true) }
        func price(_ spot: Double) -> Double { spot * 1.25 + fees / 100 }
        var left = energy, t = start, cost = 0.0, out = [Mark(time: start, cost: 0)]
        let known = slots.filter { $0.end > start }
        for slot in known {
            if slot.start.timeIntervalSince(t) > 1 { break } // lucka i priserna
            let from = max(t, slot.start), kw = draw.kw(at: from), e = min(left, slot.end.timeIntervalSince(from) / 3600 * kw)
            cost += e * price(slot.spot); left -= e
            t = left <= 1e-9 ? from.addingTimeInterval(kw > 0 ? e / kw * 3600 : 0) : slot.end
            out.append(Mark(time: t, cost: cost))
            if left <= 1e-9 { return (out, true) }
        }
        guard out.count > 1 else { return nil }
        let mean = known.map(\.spot).reduce(0, +) / Double(known.count)
        out.append(Mark(time: draw.end(left, from: t), cost: cost + left * price(mean)))
        return (out, false)
    }

    /// Räknar om slutet när morgondagens priser har kommit.
    mutating func update(_ slots: [Slot]) {
        guard !complete, let first = slots.first, first.start <= start,
              let m = Self.marks(energy: energy, draw: draw, fees: fees, flat: flat, start: start, slots: slots) else { return }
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

    /// Det som laddningen jämförs med: samma laddning från kl. 17, när många kommer hem. Startar man före kl. 12 gäller det kvällen före.
    var evening: Date {
        let day = Day.hour(start) < 12 ? Day.adding(-1, to: start) : Day.start(start)
        return Day.calendar.date(bySettingHour: 17, minute: 0, second: 0, of: day)!
    }
    /// Dygnen vars priser behövs för record.
    var days: [Date] {
        var d = Day.start(min(start, evening)), out: [Date] = []
        let last = max(end, evening.addingTimeInterval(end.timeIntervalSince(start)))
        while d < last { out.append(d); d = Day.adding(1, to: d) }
        return out
    }
    /// Den färdiga raden i listan, eller nil om priserna inte räcker.
    func record(_ slots: [Slot]) -> ChargeRecord? {
        if flat != nil { return ChargeRecord(id: id, car: car, start: start, end: end, energy: energy, cost: cost, saved: nil) }
        guard let real = Self.marks(energy: energy, draw: draw, fees: fees, flat: nil, start: start, slots: slots), real.1,
              let other = Self.marks(energy: energy, draw: draw, fees: fees, flat: nil, start: evening, slots: slots), other.1 else { return nil }
        let cost = real.0.last!.cost
        return ChargeRecord(id: id, car: car, start: start, end: end, energy: energy, cost: cost, saved: other.0.last!.cost - cost)
    }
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

    func year(_ now: Date) -> [ChargeRecord] { records.filter { Day.year($0.start) == Day.year(now) } }
    /// Dyrare laddningar dras av, så att summan är ärlig.
    static func saved(_ r: [ChargeRecord]) -> Double { r.compactMap(\.saved).reduce(0, +) }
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
