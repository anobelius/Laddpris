import Foundation

/// SMHI:s öppna prognos. Samma källa och urval som i sajtens fetchTemp.
enum SMHI {
    enum Failure: Error { case outside, noTemperature }
    private struct Forecast: Decodable {
        struct Hour: Decodable {
            struct Values: Decodable { let air_temperature: Double? }
            let time: Date
            let data: Values
        }
        let timeSeries: [Hour]
    }

    static func temperature(latitude: Double, longitude: Double, now: Date = Date()) async throws -> Int {
        let place = String(format: "lon/%.2f/lat/%.2f", locale: Locale(identifier: "en_US_POSIX"), longitude, latitude)
        let url = URL(string: "https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/\(place)/data.json")!
        let (data, response) = try await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 12))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { throw Failure.outside }
        guard status == 200 else { throw URLError(.badServerResponse) }
        guard let t = try parse(data, now: now) else { throw Failure.noTemperature }
        return t
    }

    /// Prognosen för timmen närmast nu, i hela grader. nil om den är mer än tre timmar bort.
    static func parse(_ data: Data, now: Date) throws -> Int? {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        var best: Double?, gap = 3 * 3600.0
        for h in try decoder.decode(Forecast.self, from: data).timeSeries {
            guard let v = h.data.air_temperature, v > -60, v < 50 else { continue }
            let g = abs(h.time.timeIntervalSince(now))
            if g < gap { gap = g; best = v }
        }
        return best.map { Int(($0 + 0.5).rounded(.down)) }
    }
}
