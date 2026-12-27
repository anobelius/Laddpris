import CoreLocation
import Foundation

/// En laddstation ur sajtens data/laddstationer.json (© OpenStreetMap contributors, ODbL).
/// Varje rad är en lista: lat, lon, namn, operatör, uttag, största effekt i kW, snabbladdare (1/0) och övrigt.
struct Station: Decodable, Identifiable, Hashable {
    let lat, lon: Double
    let name, network, sockets: String
    let maxKw: Double
    let fast: Bool
    let extra: String

    var id: String { "\(lat),\(lon),\(name)" }
    var coordinate: CLLocationCoordinate2D { .init(latitude: lat, longitude: lon) }
    var kw: String { maxKw > 0 ? Fmt.num(maxKw, maxKw >= 10 ? 0 : 1) + " kW" : "" }
    /// "Snabbladdare · 150 kW"
    var kind: String { [fast ? "Snabbladdare" : "Laddare", kw].filter { !$0.isEmpty }.joined(separator: " · ") }

    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        lat = try c.decode(Double.self)
        lon = try c.decode(Double.self)
        name = try c.decode(String.self)
        network = try c.decode(String.self)
        sockets = try c.decode(String.self)
        maxKw = try c.decode(Double.self)
        fast = try c.decode(Int.self) == 1
        extra = try c.decode(String.self)
    }

    func distance(from p: CLLocation) -> Double { p.distance(from: CLLocation(latitude: lat, longitude: lon)) }

    static func text(meters d: Double) -> String {
        d < 1000 ? "\(max(10, Int((d / 10).rounded()) * 10)) m" : Fmt.num(d / 1000, d < 10_000 ? 1 : 0) + " km"
    }
}

/// Listan följer med appen, så att kartan fungerar direkt. En nyare hämtas från sajten, där den uppdateras varje vecka.
enum StationStore {
    private struct File: Decodable { let updated: String; let stations: [Station] }
    private static var saved: URL { URL.cachesDirectory.appending(path: "laddstationer.json") }

    static func parse(_ data: Data) -> (updated: String, stations: [Station])? {
        guard let f = try? JSONDecoder().decode(File.self, from: data), !f.stations.isEmpty else { return nil }
        return (f.updated, f.stations)
    }

    static func local() -> [Station] {
        let bundled = Bundle.main.url(forResource: "laddstationer", withExtension: "json").flatMap { try? Data(contentsOf: $0) }.flatMap(parse)
        let cached = (try? Data(contentsOf: saved)).flatMap(parse)
        guard let cached, cached.updated > bundled?.updated ?? "" else { return bundled?.stations ?? [] }
        return cached.stations
    }

    /// nil när listan redan är färsk eller inte gick att hämta.
    static func fetch() async -> [Station]? {
        let key = "stationer-hamtade"
        guard Date.now.timeIntervalSince1970 - UserDefaults.standard.double(forKey: key) > 3 * 86400,
              let (data, response) = try? await URLSession.shared.data(from: URL(string: "https://www.elladda.nu/data/laddstationer.json")!),
              (response as? HTTPURLResponse)?.statusCode == 200, let new = parse(data), new.stations.count > 1000 else { return nil }
        try? data.write(to: saved, options: .atomic)
        UserDefaults.standard.set(Date.now.timeIntervalSince1970, forKey: key)
        return new.stations
    }
}
