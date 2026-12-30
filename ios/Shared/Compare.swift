import Foundation

/// "Lönar sig kvartspris för dig?": samma månad med olika elavtal. Samma uträkning som renderCompare i app.js.
struct ContractComparison {
    struct Row: Identifiable {
        let id: Contract
        let text: String
        /// Elpriset med moms och avgifterna, i kr/kWh. nil när priset inte är känt.
        let price: Double?
        let fee: Double
        let month: Double?
        var mine = false, cheapest = false
    }
    private(set) var rows: [Row]
    let kwh: Double
    /// Så många dygn som priserna kommer från. 0 = bara dagens priser.
    let days: Int
    /// Mer än laddaren hinner med på 30 dygn.
    let tooMuch: Bool
    /// Så många timmar per dygn som bilen behöver ladda.
    let perDay: Double

    init?(_ s: Settings, charge c: Charge, month30: [[Double]], prices: Prices, now: Date) {
        kwh = s.monthMil * c.gridPerMil
        guard kwh > 0, c.power > 0 else { return nil }
        // Med för få dygn kan svaret bli ett annat: då räknar vi på dagens priser och säger det.
        let enough = month30.count >= 25, list = enough ? month30 : [prices.slots(on: now).map(\.spot)]
        guard let smart = MonthCost.smart(list, kwhPerDay: kwh / 30, power: c.power).map({ $0 * 1.25 }), let mean = MonthCost.mean(list).map({ $0 * 1.25 }) else { return nil }
        days = enough ? month30.count : 0
        tooMuch = kwh > 720 * c.power + 0.5
        perDay = kwh / 30 / c.power
        let k = kwh, base = c.fees / 100
        func row(_ id: Contract, _ text: String, _ price: Double?, at level: Double) -> Row {
            let fee = base + (c.extra?.variable(level) ?? 0)
            return Row(id: id, text: text, price: price, fee: fee, month: price.map { ($0 + fee) * k }, mine: id == s.contract)
        }
        rows = [row(.hour, enough ? "Dygnets billigaste kvartar" : "Dagens billigaste kvartar", smart, at: smart),
                row(.month, enough ? "Snittet de senaste \(month30.count) dygnen" : "Ungefär dagens snittpris", mean, at: mean),
                row(.fixed, s.fixedPrice == nil ? "Fyll i ditt fasta pris för att jämföra" : s.contract == .fixed ? "Ditt pris" : "Priset du har fyllt i", s.fixedPrice.map { $0 / 100 }, at: mean)]
        if let low = rows.compactMap(\.month).min(), let i = rows.firstIndex(where: { $0.month == low }) { rows[i].cheapest = true }
    }
    subscript(_ c: Contract) -> Row { rows.first { $0.id == c }! }

    /// Så mycket billigare kvartspris är än ditt avtal, eller än månadspris och fast pris för den som redan har kvartspris.
    var saving: (kr: Double, than: String)? {
        let mine = rows.first { $0.mine }?.id ?? .hour, other = mine != .hour ? self[mine] : self[.fixed].month != nil ? self[.fixed] : self[.month]
        guard let a = other.month, let b = self[.hour].month else { return nil }
        return (a - b, mine == .month ? "ditt månadspris" : mine == .fixed ? "ditt fasta pris" : other.id == .fixed ? "det fasta pris du har fyllt i" : "rörligt månadspris")
    }
}

/// "Vad kostar en mil?": elbilen mot en bensin- och en dieselbil. Samma uträkning som renderPerMil i app.js.
struct MileCost {
    struct Row: Identifiable {
        enum Kind { case best, now, mean, contract, petrol, diesel }
        let id: Kind
        let title, text: String
        let perMil: Double
        var fuel: Bool { id == .petrol || id == .diesel }
    }
    let rows: [Row]
    /// Besparingen på ett år mot diesel och bensin, lägst först.
    let year: ClosedRange<Double>?
    let yearPrice: Double?

    init(_ s: Settings, charge c: Charge, best: Run?, nowRun: Run?, month30: [[Double]], month: MonthFile?, prices: Prices, now: Date) {
        var out: [Row] = []
        func add(_ id: Row.Kind, _ title: String, _ price: Double?, _ note: String = "") {
            guard let price else { return }
            out.append(Row(id: id, title: title, text: "\(Fmt.ore(price * 100))/kWh med avgifter" + note, perMil: price * c.gridPerMil))
        }
        if s.contract == .hour {
            if c.energy > 0 {
                add(.best, "Elbil, billigaste tiden", best.map { $0.cost / c.energy })
                if let nowRun, let best, nowRun.cost - best.cost > 0.5 { add(.now, "Elbil, laddar nu", nowRun.cost / c.energy) }
            }
            if month30.count >= 25, let mean = MonthCost.mean(month30).map({ $0 * 1.25 }) {
                add(.mean, "Elbil, snittpris", mean + c.fees / 100 + (c.extra?.variable(mean) ?? 0), ", senaste \(month30.count) dygnen")
            }
        } else { add(.contract, s.contract == .fixed ? "Elbil, ditt fasta pris" : "Elbil, ditt månadspris", s.contractPrice(month, prices: prices, now: now)) }
        out.append(Row(id: .petrol, title: "Bensinbil", text: "\(Fmt.num(s.petrolUse, 2)) l/mil · \(Fmt.kr(s.petrol))/l", perMil: s.petrol * s.petrolUse))
        out.append(Row(id: .diesel, title: "Dieselbil", text: "\(Fmt.num(s.dieselUse, 2)) l/mil · \(Fmt.kr(s.diesel))/l", perMil: s.diesel * s.dieselUse))
        rows = out
        // Året räknas på årets snittpris och utan vinterpåslag, eftersom det bara är kallt en del av året.
        let spot = s.contract == .fixed ? s.fixedPrice.map { $0 / 100 } : s.area.flatMap { month?.yearAverage($0, now: now) }.map { $0 * 1.25 }
        let perMil = c.car.mil / (s.losses ? 0.9 : 1), kwh = s.monthMil * 12 * perMil
        yearPrice = spot
        if let spot, kwh <= 365 * 24 * c.power + 0.5 {
            let ev = (spot + c.fees / 100) * perMil, saved = out.filter(\.fuel).map { (($0.perMil - ev) * s.monthMil * 12 / 10).rounded() * 10 }.sorted()
            year = saved[0] > 0 ? saved[0]...saved[1] : nil
        } else { year = nil }
    }
}

extension MonthCost {
    /// Dygnens snittpris i kr/kWh utan moms.
    static func mean(_ days: [[Double]]) -> Double? {
        let days = days.filter { !$0.isEmpty }
        return days.isEmpty ? nil : days.map { $0.reduce(0, +) / Double($0.count) }.reduce(0, +) / Double(days.count)
    }
}

/// Elprishistoriken, ur samma fil som sajtens sida Elprishistorik.
extension MonthFile {
    struct Period: Identifiable, Equatable { let id: Date; let ore: Double; let days: Int }
    func row(_ area: Area) -> [Double?] { ([Area.SE1: SE1, .SE2: SE2, .SE3: SE3, .SE4: SE4][area] ?? nil) ?? [] }
    private var first: Date? {
        let p = start.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? Day.calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2])) : nil
    }
    /// Dygnens snittpriser med moms i öre/kWh, till och med i dag.
    func daily(_ area: Area, now: Date) -> [Period] {
        guard let first, let today = Day.calendar.dateComponents([.day], from: first, to: Day.start(now)).day else { return [] }
        return row(area).prefix(max(0, today + 1)).enumerated().compactMap { i, v in v.map { Period(id: Day.adding(i, to: first), ore: $0 * 1.25, days: 1) } }
    }
    /// Snittet per månad eller år. Dygnen vägs lika, som på sajten.
    static func grouped(_ days: [Period], by unit: Calendar.Component) -> [Period] {
        var out: [(id: Date, sum: Double, n: Int)] = []
        let parts: Set<Calendar.Component> = unit == .year ? [.year] : [.year, .month]
        for d in days {
            let id = Day.calendar.date(from: Day.calendar.dateComponents(parts, from: d.id))!
            if out.last?.id == id { out[out.count - 1].sum += d.ore; out[out.count - 1].n += 1 } else { out.append((id, d.ore, 1)) }
        }
        return out.map { Period(id: $0.id, ore: $0.sum / Double($0.n), days: $0.n) }
    }
    /// Snittet de senaste 365 dagarna i kr/kWh utan moms. nil när för många dagar saknas.
    func yearAverage(_ area: Area, now: Date) -> Double? {
        guard let first, let today = Day.calendar.dateComponents([.day], from: first, to: Day.start(now)).day, today >= 0 else { return nil }
        let v = row(area).prefix(today + 1).suffix(365).compactMap { $0 }
        return v.count > 300 ? v.reduce(0, +) / Double(v.count) / 100 : nil
    }
}
