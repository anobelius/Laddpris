import Foundation

/// De senaste dygnens elpriser, för vad laddningen kostar per månad med kvartspris. Samma uträkning som sajtens contractStats.
struct MonthCost {
    /// Snittet av priset under varje dygns billigaste kvartar, i kr/kWh utan moms. Ett dygn är en lista med priser i lika långa perioder.
    static func smart(_ days: [[Double]], kwhPerDay: Double, power: Double) -> Double? {
        let days = days.filter { !$0.isEmpty }
        guard !days.isEmpty, kwhPerDay > 0, power > 0 else { return nil }
        let sum = days.reduce(0.0) { total, day in
            let length = day.count > 30 ? 0.25 : 1.0, need = min(kwhPerDay / power, Double(day.count) * length)
            var got = 0.0, cost = 0.0
            for spot in day.sorted() where got < need - 1e-9 {
                let h = min(length, need - got)
                cost += spot * h
                got += h
            }
            return total + cost / got
        }
        return sum / Double(days.count)
    }

    private struct Store: Codable { var area: Area; var days: [String: [Double]] }
    private static let key = "manadens-dygn"
    /// De senaste 30 dygnen till och med i dag. Priserna för ett dygn ändras inte, så bara nya dygn hämtas.
    static func load(_ area: Area, now: Date = Date()) async -> [[Double]] {
        let dates = (0..<30).map { Day.adding(-$0, to: now) }, wanted = Set(dates.map { Day.iso($0) })
        var store = Settings.store.data(forKey: key).flatMap { try? JSONDecoder().decode(Store.self, from: $0) } ?? Store(area: area, days: [:])
        if store.area != area { store = Store(area: area, days: [:]) }
        store.days = store.days.filter { wanted.contains($0.key) }
        let missing = dates.filter { store.days[Day.iso($0)] == nil }
        if !missing.isEmpty {
            await withTaskGroup(of: (String, [Double]?).self) { group in
                for d in missing { group.addTask { (Day.iso(d), (try? await PriceService.day(area, d))?.map(\.spot)) } }
                for await (iso, day) in group { if let day, !day.isEmpty { store.days[iso] = day } }
            }
            if !Task.isCancelled, let data = try? JSONEncoder().encode(store) { Settings.store.set(data, forKey: key) }
        }
        return Array(store.days.values)
    }
}
