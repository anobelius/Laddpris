import Foundation

/// Dagens läge i en mening, överst på fliken Elpris.
enum Outlook {
    static func text(_ prices: Prices, now: Date, hourly: Bool) -> String? {
        guard let here = prices.slot(at: now) else { return nil }
        let next = now.floored(to: 3600).addingTimeInterval(3600)
        // Snittet för varje kommande timme.
        let groups: [Date: [Slot]] = Dictionary(grouping: prices.slots.filter { $0.start >= next }, by: { $0.start.floored(to: 3600) })
        var ahead: [(start: Date, ore: Double)] = []
        for start in groups.keys.sorted() {
            let ore: [Double] = groups[start]!.map(\.ore)
            ahead.append((start: start, ore: ore.reduce(0, +) / Double(ore.count)))
        }
        guard let low = ahead.min(by: { $0.ore < $1.ore }), let high = ahead.max(by: { $0.ore < $1.ore }) else { return nil }
        let drop = here.ore - low.ore, rise = high.ore - here.ore
        if here.ore < 5 { return "Elpriset är nära noll just nu." }
        // Skillnader under 10 öre eller 15 % är inget att vänta på.
        if drop < 10 || drop / here.ore < 0.15 {
            return rise < 10 || rise / here.ore < 0.15 ? "Elpriset ändras inte mycket de närmaste timmarna." : "Elen är billig nu. Senare blir den dyrare."
        }
        let word = Day.word(low.start, now: now), clock = "kl.\u{a0}" + Day.clock(low.start), when = word == "idag" ? clock : word + " " + clock
        let part = low.ore / here.ore
        let how = low.ore < 5 ? "nära noll" : (0.45...0.55).contains(part) ? "ungefär hälften så högt" : "ca \(Int(((1 - part) * 20).rounded()) * 5) % lägre"
        return hourly ? "Vänta till \(when), då är elpriset \(how)." : "Lägst blir elpriset \(when), \(how)."
    }
}
