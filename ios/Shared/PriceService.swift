import Foundation

/// Elpriserna för i dag och, när de har kommit, i morgon.
struct Prices: Codable, Equatable {
    let area: Area
    let slots: [Slot]
    let day: Date
    let hasTomorrow: Bool
    let fetched: Date

    func slots(on d: Date) -> [Slot] { slots.filter { Day.same($0.start, d) } }
    func slot(at d: Date) -> Slot? { slots.first { $0.start <= d && d < $0.end } }
    /// Behöver priserna hämtas igen? Nya priser för i morgon kommer runt kl. 13.
    func stale(now: Date) -> Bool {
        !Day.same(day, now) || (!hasTomorrow && Day.hour(now) >= 12 && now.timeIntervalSince(fetched) > 600)
    }
}

/// Hämtar från samma öppna källa som sajten: elprisetjustnu.se. Senaste svaret sparas, så att appen
/// och widgeten visar priserna direkt och även utan nät.
enum PriceService {
    enum Failure: Error { case noPrices }
    private struct Row: Decodable { let SEK_per_kWh: Double; let time_start: Date; let time_end: Date }

    static func cached(_ area: Area, now: Date = Date()) -> Prices? {
        guard let data = Settings.store.data(forKey: "prices-" + area.rawValue),
              let p = try? JSONDecoder().decode(Prices.self, from: data), Day.same(p.day, now) else { return nil }
        return p
    }

    static func load(_ area: Area, now: Date = Date()) async throws -> Prices {
        let old = cached(area, now: now)
        if let old, !old.stale(now: now) { return old }
        // Dygnets priser ändras inte när de har kommit: bara morgondagen behöver hämtas om i dag redan finns.
        async let tomorrow = Day.hour(now) >= 12 ? try? day(area, Day.adding(1, to: now)) : nil
        let kept = old?.slots(on: now) ?? []
        let today = kept.isEmpty ? try await day(area, now) : kept
        guard let today, !today.isEmpty else { throw Failure.noPrices }
        let next = await tomorrow ?? []
        let p = Prices(area: area, slots: (today + next).sorted { $0.start < $1.start }, day: Day.start(now), hasTomorrow: !next.isEmpty, fetched: now)
        if let data = try? JSONEncoder().encode(p) { Settings.store.set(data, forKey: "prices-" + area.rawValue) }
        return p
    }

    /// De senaste priserna som går att få: hämtade nu, eller sparade om nätet saknas.
    static func any(_ area: Area, now: Date) async -> Prices? {
        let loaded = try? await load(area, now: now)
        return loaded ?? cached(area, now: now)
    }

    /// nil när dygnets priser inte har kommit än (404).
    private static func day(_ area: Area, _ date: Date) async throws -> [Slot]? {
        let iso = Day.iso(date)
        let url = URL(string: "https://www.elprisetjustnu.se/api/v1/prices/\(iso.prefix(4))/\(iso.dropFirst(5))_\(area.rawValue).json")!
        let (data, response) = try await URLSession.shared.data(for: URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { return nil }
        guard status == 200 else { throw URLError(.badServerResponse) }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode([Row].self, from: data).map { Slot(start: $0.time_start, end: $0.time_end, spot: $0.SEK_per_kWh) }
    }
}
