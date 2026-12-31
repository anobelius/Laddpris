import Foundation

/// Det som priset för en laddning räknas med. Sparas med laddningen, så att den går att räkna om när man rättar den.
struct ChargeTerms: Codable, Equatable {
    let area: Area
    /// Öre/kWh med moms.
    let fees: Double
    var extra: GridExtra?
    /// Hela priset i kr/kWh med månadspris eller fast pris. nil = kvartspris.
    var flat: Double?
    /// kWh från elnätet per mil.
    var perMil: Double?

    init(area: Area, fees: Double, extra: GridExtra?, flat: Double?, perMil: Double?) {
        self.area = area; self.fees = fees; self.extra = extra; self.flat = flat; self.perMil = perMil
    }
    /// Dina val, med avgifterna och månadspriset som gällde när bilen laddade. nil när priset inte går att räkna.
    init?(_ s: Settings, car: Car, at start: Date, month: MonthFile?, prices: Prices?) {
        guard let area = s.area else { return nil }
        let c = Charge(car: car, settings: s, now: start), flat = s.contractPrice(month, prices: prices, now: start)
        if s.contract != .hour, flat == nil { return nil }
        self.init(area: area, fees: s.fees(at: start), extra: c.extra, flat: flat, perMil: c.gridPerMil)
    }
}

/// En laddning att räkna på: tiden den pågick och hur många kWh det blev, jämnt fördelat över tiden.
struct ChargeInput: Equatable {
    var id = UUID()
    var car: String
    var start: Date
    var end: Date
    /// kWh från elnätet.
    var energy: Double
    var terms: ChargeTerms
    /// Man har själv kontrollerat antalet kWh.
    var checked = false

    var hours: Double { end.timeIntervalSince(start) / 3600 }
    var power: Double { hours > 0 ? energy / hours : 0 }

    /// Varför laddningen inte går att spara, eller nil.
    func problem(now: Date) -> String? {
        if end <= start { return "Laddningen måste sluta efter att den började." }
        if end > now.addingTimeInterval(60) { return "Laddningen kan inte sluta i framtiden." }
        if hours > 72 { return "Laddningen kan vara högst tre dygn." }
        if !(energy > 0) { return "Skriv hur många kWh det blev." }
        // 22 kW är mest för en laddbox hemma. Lite marginal för avrundade klockslag.
        if power > 24 { return "Så mycket hinner en laddbox inte ladda. Kontrollera tiden och antalet kWh." }
        return nil
    }

    /// Det som laddningen jämförs med: samma laddning från kl. 17, när många kommer hem. Startar man före kl. 12 gäller det kvällen före.
    var evening: Date {
        let day = Day.hour(start) < 12 ? Day.adding(-1, to: start) : Day.start(start)
        return Day.calendar.date(bySettingHour: 17, minute: 0, second: 0, of: day)!
    }
    /// Dygnen vars priser behövs för record.
    var days: [Date] {
        guard terms.flat == nil else { return [] }
        var d = Day.start(min(start, evening)), out: [Date] = []
        let last = max(end, evening.addingTimeInterval(end.timeIntervalSince(start)))
        while d < last { out.append(d); d = Day.adding(1, to: d) }
        return out
    }
    /// Den färdiga raden i listan, eller nil om priserna inte räcker.
    func record(_ slots: [Slot]) -> ChargeRecord? {
        guard energy > 0, power > 0 else { return nil }
        func cost(from t: Date) -> Double? {
            guard let m = ChargeSession.marks(energy: energy, power: power, fees: terms.fees, extra: terms.extra, flat: terms.flat, start: t, slots: slots), m.1 else { return nil }
            return m.0.last?.cost
        }
        guard let mine = cost(from: start) else { return nil }
        var saved: Double?
        if terms.flat == nil {
            guard let other = cost(from: evening) else { return nil }
            saved = other - mine
        }
        return ChargeRecord(id: id, car: car, start: start, end: end, energy: energy, cost: mine, saved: saved, terms: terms, checked: checked)
    }
}

/// Summan av några laddningar.
struct ChargeStats: Equatable {
    let count: Int
    let cost, energy: Double
    /// Jämfört med kl. 17. Dyrare laddningar dras av, så att summan är ärlig. nil utan kvartspris.
    let saved: Double?
    /// Hur långt laddningarna räcker, i mil. nil när det saknas uppgift för någon av dem.
    let mil: Double?
    /// Så många som man själv har kontrollerat.
    let checked: Int

    init(_ list: [ChargeRecord]) {
        count = list.count
        cost = list.map(\.cost).reduce(0, +)
        energy = list.map(\.energy).reduce(0, +)
        let s = list.compactMap(\.saved)
        saved = s.isEmpty ? nil : s.reduce(0, +)
        let m = list.compactMap(\.mil)
        mil = m.isEmpty || m.count < list.count ? nil : m.reduce(0, +)
        checked = list.filter { $0.checked == true }.count
    }
    /// Snittet i öre/kWh med avgifter.
    var ore: Double? { energy > 0 ? cost / energy * 100 : nil }
    /// Samma sträcka med bensinbilen från inställningarna.
    func petrol(_ s: Settings) -> Double? { mil.map { $0 * s.petrolUse * s.petrol } }

    /// En uppskattning ska inte se exakt ut: "ca 150 kr". nil när skillnaden är för liten för att nämnas.
    static func about(_ v: Double) -> String? {
        let a = abs(v), step = a >= 1000 ? 50.0 : a >= 100 ? 10 : a >= 20 ? 5 : 1, r = (a / step).rounded() * step
        return r > 0 ? "ca \(Fmt.num(r, 0))\u{a0}kr" : nil
    }

    struct Month: Identifiable, Equatable { let id: Date; let stats: ChargeStats }
    static func month(_ d: Date) -> Date { Day.calendar.date(from: Day.calendar.dateComponents([.year, .month], from: d))! }
    /// De senaste tolv månaderna, även de utan laddningar.
    static func months(_ list: [ChargeRecord], now: Date) -> [Month] {
        let by = Dictionary(grouping: list) { month($0.start) }
        return (0..<12).reversed().map { n in
            let m = Day.calendar.date(byAdding: .month, value: -n, to: month(now))!
            return Month(id: m, stats: ChargeStats(by[m] ?? []))
        }
    }
}

extension ChargeRecord {
    /// Sträckan som laddningen räcker till.
    var mil: Double? {
        // Laddningar från äldre versioner av appen saknar uppgiften: då räknas den från bilens namn.
        guard let per = terms?.perMil ?? Car.all.first(where: { $0.name == car }).map({ $0.mil / 0.9 }), per > 0 else { return nil }
        return energy / per
    }
}
