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
    /// Effekten som en annan version av samma bil laddar med.
    let acAlt: Double?
    let fas: Int?
    let enfas: Double?
    /// Ungefärlig tid i minuter för snabbladdning 10–80 %.
    let dc: Int?
    let vp: Int?
    let popular: Bool?
    let prel: Bool?
    let drift: String?
    /// Fler ord som sökningen hittar bilen på.
    let sok: String?
    /// Snabbladdning var tillval, och villkoret för laddtiden.
    let dcVal: Bool?
    let dcNot: String?
    var dcNote: String {
        (dcNot.map { " Snabbladdningstiden: \($0)" } ?? "") + (dcVal == true ? " Snabbladdning kräver CCS-uttag, som var tillval." : "")
    }

    /// Modellen utan märket, för listor där märket står som rubrik.
    var model: String { name.hasPrefix(brand + " ") ? String(name.dropFirst(brand.count + 1)) : name }

    /// "från 2025 –", "2021–2024" eller "väntas 2027".
    func years(now: Date = Date()) -> String {
        guard let fran else { return "" }
        if fran > Day.year(now) { return "väntas \(fran)" }
        guard let till else { return "från \(fran)\u{a0}–" }
        return till == fran ? "\(fran)" : "\(fran)–\(till)"
    }

    /// Årtalen, och på en egen rad det som skiljer versionen från andra med samma namn.
    func detail(now: Date = Date()) -> String {
        [[extra, years(now: now)].filter { !$0.isEmpty }.joined(separator: " · "), drift ?? ""].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    static let all: [Car] = {
        guard let url = Bundle.main.url(forResource: "cars", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Car].self, from: data)) ?? []
    }()
    static let byID: [String: Car] = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
    static func find(_ id: String?) -> Car? { id.flatMap { byID[$0] } }

    static let customID = "custom"
    /// "Annan bil": bara batteriets storlek är känd. Förbrukningen är samma antagande som på sajten.
    static func custom(kwh: Double) -> Car {
        Car(id: customID, brand: "", name: "Annan bil", extra: "", fran: nil, till: nil, kwh: kwh, mil: 1.8, ac: nil, acAlt: nil, fas: nil, enfas: nil,
            dc: nil, vp: nil, popular: nil, prel: nil, drift: nil, sok: nil, dcVal: nil, dcNot: nil)
    }
    var isCustom: Bool { id == Self.customID }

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
            let tokens = Self.words(car.name + " " + car.extra + " " + (car.drift ?? "") + " " + (car.sok ?? "")) + alias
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

/// Vinterläget: av, mild, kall eller sträng, eller en temperatur som "t-6". Skrivs likadant som i sajtens cars.js.
struct Winter: RawRepresentable, Codable, Hashable, CaseIterable, Identifiable {
    static let off = Winter("none"), mild = Winter("mild"), cold = Winter("cold"), harsh = Winter("harsh")
    static let allCases = [off, mild, cold, harsh]
    let rawValue: String
    var id: String { rawValue }

    private init(_ raw: String) { rawValue = raw }
    init?(rawValue: String) {
        self.rawValue = rawValue
        if temperature == nil && !["none", "mild", "cold", "harsh"].contains(rawValue) { return nil }
    }
    init(temperature t: Int) { rawValue = "t\(min(50, max(-60, t)))" }
    var temperature: Int? { rawValue.hasPrefix("t") ? Int(rawValue.dropFirst()) : nil }

    var name: String {
        if let t = temperature { return String(t).replacingOccurrences(of: "-", with: "\u{2212}") + "\u{a0}°C" }
        return ["mild": "Mild", "cold": "Kall", "harsh": "Sträng"][rawValue] ?? "Av"
    }

    /// Samma påslag som window.VOLTLADD_WINTER och voltladdLevel i cars.js. loss är andelen av elen som når batteriet.
    private struct Level { let use, noPump, loss: Double }
    /// −20, −10, 0 och +10 °C. Däremellan räknas rakt mellan nivåerna.
    private static let steps = [Level(use: 1.45, noPump: 1.55, loss: 0.82), Level(use: 1.25, noPump: 1.35, loss: 0.85),
                                Level(use: 1.1, noPump: 1.15, loss: 0.87), Level(use: 1, noPump: 1, loss: 0.9)]
    private var level: Level {
        guard let t = temperature else { return Self.steps[["harsh": 0, "cold": 1, "mild": 2][rawValue] ?? 3] }
        let c = Double(min(10, max(-20, t)) + 20) / 10, i = min(2, Int(c)), k = c - Double(i), a = Self.steps[i], b = Self.steps[i + 1]
        return Level(use: a.use + (b.use - a.use) * k, noPump: a.noPump + (b.noPump - a.noPump) * k, loss: a.loss + (b.loss - a.loss) * k)
    }
    var loss: Double { level.loss }
    func use(_ car: Car) -> Double { car.vp == 0 ? level.noPump : level.use }
}

enum Contract: String, Codable, CaseIterable, Identifiable {
    case hour, month, fixed
    var id: String { rawValue }
    var name: String {
        switch self {
        case .hour: return "Kvartspris"
        case .month: return "Månadspris"
        case .fixed: return "Fast pris"
        }
    }
}

/// Besökarens val. Delas mellan appen och widgeten.
struct Settings: Codable, Equatable {
    static let boxes: [Double] = [2.3, 3.7, 7.4, 11, 22]
    static let group = "group.nu.elladda.app"

    var area: Area?
    /// Elområdet följer var man är och uppdateras när appen öppnas.
    var autoArea = false
    var car: String?
    /// Sparade bilar i den ordning de lades till. car är den som är vald.
    var garage: [String] = []
    var box: Double = 11
    /// Nätavgift, energiskatt och påslag i öre/kWh.
    var fees: Double = 80
    /// En del av elen blir värme i laddaren och når aldrig batteriet.
    var losses = true
    var winter: Winter = .off
    /// När temperaturen i winter hämtades.
    var tempTime: Date?
    /// Körsträckan per månad i mil. 125 är sajtens förval.
    var mil: Double = 125
    /// Visar kostnaden per månad. Av: effektavgiften räknas på förvalet 125 mil.
    var monthly = true
    var monthMil: Double { monthly ? mil : 125 }
    var from: Double = 20
    var to: Double = 80
    var contract: Contract = .hour
    /// Elpriset i ett fast avtal, i öre/kWh med moms.
    var fixedPrice: Double?
    /// Egen laddeffekt i kW i stället för box.
    var ownPower = false
    var ownKw: Double = 6.9
    /// Batteriet i "Annan bil", i kWh.
    var battery: Double = 60
    var powerFee = false
    var network: String?
    /// kr/kW för "Annat nätbolag".
    var ownFee: Double?
    /// Huvudsäkringen i ampere. nil = vet inte.
    var fuse: Double?

    var kw: Double { ownPower ? min(400, max(0.5, ownKw)) : box }
    static let maxCars = 3
    /// En ensam bil behöver inte ligga i garage.
    var myCars: [String] { car.map { garage.contains($0) ? garage : [$0] } ?? [] }
    func find(_ id: String?) -> Car? { id == Car.customID ? .custom(kwh: min(250, max(5, battery))) : Car.find(id) }
    /// Byter till en sparad bil, eller ersätter den valda med en ny.
    mutating func choose(_ id: String) {
        garage = myCars
        if !garage.contains(id) {
            if let i = garage.firstIndex(where: { $0 == car }) { garage[i] = id } else { garage = [id] }
        }
        car = id
    }
    mutating func add(_ id: String) {
        garage = myCars
        if !garage.contains(id), garage.count < Self.maxCars { garage.append(id) }
        if garage.contains(id) { car = id }
    }
    mutating func removeCar() {
        garage = myCars.filter { $0 != car }
        car = garage.first
    }
    var chosenCar: Car? { find(car) }

    static var store: UserDefaults { UserDefaults(suiteName: group) ?? .standard }
    static func load() -> Settings {
        guard let data = store.data(forKey: "settings") else { return Settings() }
        return (try? JSONDecoder().decode(Settings.self, from: data)) ?? Settings()
    }
    func save() { if let data = try? JSONEncoder().encode(self) { Self.store.set(data, forKey: "settings") } }
}

extension Settings {
    /// Varje fält läses för sig, så att val från äldre versioner av appen följer med när nya fält tillkommer.
    init(from decoder: Decoder) throws {
        self.init()
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func read<T: Decodable>(_ key: CodingKeys, _ value: inout T) { if let v = try? c.decode(T.self, forKey: key) { value = v } }
        area = try? c.decode(Area.self, forKey: .area)
        car = try? c.decode(String.self, forKey: .car)
        read(.box, &box); read(.garage, &garage); read(.fees, &fees); read(.losses, &losses); read(.winter, &winter); read(.mil, &mil); read(.monthly, &monthly); read(.from, &from); read(.to, &to)
        read(.contract, &contract); read(.ownPower, &ownPower); read(.ownKw, &ownKw); read(.battery, &battery); read(.powerFee, &powerFee); read(.autoArea, &autoArea)
        fixedPrice = try? c.decode(Double.self, forKey: .fixedPrice)
        tempTime = try? c.decode(Date.self, forKey: .tempTime)
        network = try? c.decode(String.self, forKey: .network)
        ownFee = try? c.decode(Double.self, forKey: .ownFee)
        fuse = try? c.decode(Double.self, forKey: .fuse)
    }
}
