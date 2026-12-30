import Foundation

/// Rådet i en mening, för widgeten och Siri: när det är billigast att ladda och vad det kostar.
enum Advice: Equatable {
    /// when är till exempel "nu" eller "i natt kl. 01:00–06:45".
    case timed(when: String, cost: Double)
    /// Månadspris eller fast pris: samma kostnad när man än laddar.
    case flat(cost: Double)
    case missing(String)

    init(_ s: Settings, car: Car, prices: Prices, month: MonthFile?, now: Date) {
        let c = Charge(car: car, settings: s, now: now)
        if s.contract != .hour {
            if let price = s.contractPrice(month, prices: prices, now: now) { self = .flat(cost: c.energy * price + (Plan(car: car, settings: s, prices: prices, now: now).best?.extra ?? 0)) }
            else { self = .missing(s.contract == .fixed ? "Fyll i ditt elpris i appen." : "Månadens snittpris kunde inte hämtas.") }
            return
        }
        let plan = Plan(car: car, settings: s, prices: prices, now: now)
        guard let best = plan.best else {
            self = .missing(prices.hasTomorrow ? "Elpriserna räcker inte hela laddningen." : "Nya priser kommer runt kl. 13.")
            return
        }
        self = .timed(when: plan.span.map { Fmt.span($0, now: now) } ?? Fmt.run(best, now: now), cost: best.cost)
    }

    func spoken(car: Car) -> String {
        switch self {
        case let .timed(when, cost): return "Det är billigast att ladda \(when). Då kostar det ca \(Fmt.kr(cost)) för \(car.isCustom ? "din bil" : car.name)."
        case let .flat(cost): return "Med ditt elavtal kostar det lika mycket när du än laddar, ca \(Fmt.kr(cost)) för \(car.isCustom ? "din bil" : car.name)."
        case let .missing(text): return text
        }
    }
}

/// Elpriset per hel timme, för widgeten med elpriset och för Siri.
struct PriceHours: Equatable {
    struct Hour: Equatable, Identifiable { let start: Date; let ore: Double; var id: Date { start } }
    /// Ett dygn i taget: från nu och framåt, eller så många timmar bakåt som behövs när morgondagens priser saknas.
    let hours: [Hour]
    let current: Date
    let now: Double
    let low: Hour

    init?(_ prices: Prices, now: Date) {
        let all = Dictionary(grouping: prices.slots) { $0.start.floored(to: 3600) }
            .map { Hour(start: $0.key, ore: $0.value.map(\.ore).reduce(0, +) / Double($0.value.count)) }.sorted { $0.start < $1.start }
        let this = now.floored(to: 3600)
        guard let slot = prices.slot(at: now), let i = all.firstIndex(where: { $0.start == this }) else { return nil }
        let from = max(0, min(i, all.count - 24))
        hours = Array(all[from..<min(all.count, from + 24)])
        current = this
        self.now = slot.ore
        low = hours.filter { $0.start >= this }.min { $0.ore < $1.ore }!
    }

    var lowText: String { low.start == current ? "Lägst just nu" : "Lägst kl. \(Day.clock(low.start)), \(Fmt.ore(low.ore))" }
    func spoken(now d: Date, area: Area) -> String {
        "Elpriset i \(area.rawValue) är \(Fmt.ore(now)) per kilowattimme just nu, med moms men utan nätavgift och skatt."
            + (low.start == current ? " Det är den billigaste timmen framöver." : " Billigast blir det \(Day.word(low.start, now: d)) kl. \(Day.clock(low.start)), \(Fmt.ore(low.ore)).")
    }
}
