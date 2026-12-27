import Foundation

/// En elbil ur cars.json, som skrivs av ios/scripts/bilar.js från sajtens cars.js.
struct Car: Codable, Identifiable, Hashable {
    let id: String
    let brand: String
    let name: String
    let extra: String
    let fran: Int?
    let till: Int?
    /// Användbar batterikapacitet i kWh och förbrukning i kWh/mil, utan laddförluster.
    let kwh: Double
    let mil: Double
    let ac: Double?
    let fas: Int?
    let enfas: Double?
    /// Ungefärlig tid i minuter för snabbladdning 10–80 %.
    let dc: Int?
    let vp: Int?
    let popular: Bool?
    let prel: Bool?
    let drift: String?

    /// Modellen utan märket, för listor där märket står som rubrik.
    var model: String { name.hasPrefix(brand + " ") ? String(name.dropFirst(brand.count + 1)) : name }

    /// "från 2025", "2021–2024" eller "väntas 2027".
    func years(now: Date = Date()) -> String {
        guard let fran else { return "" }
        if fran > Day.year(now) { return "väntas \(fran)" }
        guard let till else { return "från \(fran)" }
        return till == fran ? "\(fran)" : "\(fran)–\(till)"
    }

    /// Det som skiljer versionen från andra med samma namn.
    func detail(now: Date = Date()) -> String {
        [years(now: now), extra, drift ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    static let all: [Car] = {
        guard let url = Bundle.main.url(forResource: "cars", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Car].self, from: data)) ?? []
    }()
    static let byID: [String: Car] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
    static func find(_ id: String?) -> Car? { id.flatMap { byID[$0] } }

    /// Sökning på början av orden, utan accenter: "vw id4", "skoda 85", "model y".
    static func search(_ query: String, in cars: [Car]) -> [Car] {
        let words = Self.words(query)
        guard !words.isEmpty else { return cars }
        let joined = words.joined()
        func starts(_ car: Car) -> Bool {
            Self.words(car.name).joined().hasPrefix(joined) || Self.words(car.model).joined().hasPrefix(joined)
        }
        let hits = cars.filter { car in
            let alias = ["Volkswagen": ["vw", "folkvagn"], "Mercedes-Benz": ["mb", "merca"]][car.brand] ?? []
            let tokens = Self.words(car.name + " " + car.extra + " " + (car.drift ?? "")) + alias
            let short = Self.words(car.model).joined()
            // Ord får också träffa modellen ihopskriven: "vw id4" hittar ID.4.
            return starts(car) || words.allSatisfy { w in tokens.contains { $0.hasPrefix(w) } || short.hasPrefix(w) }
        }
        // "EV 6" ska inte ge EV2 61 kWh: slutar sökningen på en siffra går modellnamnet före.
        if words.count > 1, words.last!.first!.isNumber, hits.contains(where: starts) { return hits.filter(starts) }
        return hits
    }

    private static func words(_ text: String) -> [String] {
        text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US"))
            .split { $0 == " " || $0 == "/" || $0 == "-" || $0 == "–" || $0 == "·" }
            .map { $0.filter { $0.isLetter || $0.isNumber } }.filter { !$0.isEmpty }
    }
}

enum Area: String, Codable, CaseIterable, Identifiable {
    case SE1, SE2, SE3, SE4
    var id: String { rawValue }
    var city: String {
        switch self {
        case .SE1: return "Luleå"
        case .SE2: return "Sundsvall"
        case .SE3: return "Stockholm"
        case .SE4: return "Malmö"
        }
    }
}

enum Winter: String, Codable, CaseIterable, Identifiable {
    case none, mild, cold, harsh
    var id: String { rawValue }
    var name: String {
        switch self {
        case .none: return "Av"
        case .mild: return "Mild"
        case .cold: return "Kall"
        case .harsh: return "Sträng"
        }
    }
    /// Samma påslag som window.VOLTLADD_WINTER i cars.js. loss är andelen av elen som når batteriet.
    var loss: Double { [.none: 0.9, .mild: 0.87, .cold: 0.85, .harsh: 0.82][self]! }
    func use(_ car: Car) -> Double {
        let noPump = car.vp == 0
        switch self {
        case .none: return 1
        case .mild: return noPump ? 1.15 : 1.1
        case .cold: return noPump ? 1.35 : 1.25
        case .harsh: return noPump ? 1.55 : 1.45
        }
    }
}

enum Theme: String, Codable, CaseIterable, Identifiable {
    case light, dark
    var id: String { rawValue }
}

/// Besökarens val. Delas mellan appen och widgeten.
struct Settings: Codable, Equatable {
    static let boxes: [Double] = [2.3, 3.7, 7.4, 11, 22]
    static let group = "group.nu.elladda.app"

    var area: Area?
    var car: String?
    var box: Double = 11
    /// Nätavgift, energiskatt och påslag i öre/kWh.
    var fees: Double = 80
    var winter: Winter = .none
    var from: Double = 20
    var to: Double = 80
    /// nil följer telefonen. Nya fält måste vara valfria, annars går sparade val från äldre versioner förlorade.
    var theme: Theme?

    static var store: UserDefaults { UserDefaults(suiteName: group) ?? .standard }
    static func load() -> Settings {
        guard let data = store.data(forKey: "settings") else { return Settings() }
        return (try? JSONDecoder().decode(Settings.self, from: data)) ?? Settings()
    }
    func save() { if let data = try? JSONEncoder().encode(self) { Self.store.set(data, forKey: "settings") } }
}
