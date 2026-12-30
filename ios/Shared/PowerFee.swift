import Foundation

/// Ett nätbolag ur natbolag.json, som skrivs av ios/scripts/bilar.js från listan i sajtens app.js.
struct Network: Decodable, Identifiable {
    struct Part: Decodable {
        let vinter, sommar: Double
        /// Timmarna som räknas, från och till. Tomt betyder hela dygnet.
        let tider: [[Int]]
        func covers(_ h: Int) -> Bool { tider.isEmpty || tider.contains { $0[0] < $0[1] ? h >= $0[0] && h < $0[1] : h >= $0[0] || h < $0[1] } }
    }
    struct Newer: Decodable { let delar: [Part]; let text: String }
    let id, namn, text: String
    /// Elområdet där nätet ligger. Saknas för bolag utan effektavgift, som ofta finns i flera.
    let omr: String?
    let delar: [Part]
    /// Så många av månadens högsta timmar ger snittet.
    let n: Int
    let vardag, skar, sommarHelaDygnet: Bool
    /// Flera av de högsta timmarna får vara från samma dygn. normaltid: tiderna gäller vintertid året runt.
    let sammaDygn, normaltid: Bool
    let nytt: Newer?
    /// Nätbolagets prislista.
    let lank: String?
    let nivaer: [Double]?
    /// Kr/kWh extra för överföringen, från och till vilken timme på vardagar november–mars.
    let hogTid: [Double]?
    let lagenhet, alternativ: Bool?
    /// Nätavgiften i öre/kWh och andelen av elpriset i procent, för 2026 och 2027. kvart: andelen följer varje kvarts pris.
    let nat, andel: [Double]?
    let kvart: Bool?

    static let other = "annat"
    static let all: [Network] = {
        guard let url = Bundle.main.url(forResource: "natbolag", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Network].self, from: data)) ?? []
    }()
    static func find(_ id: String?) -> Network? { all.first { $0.id == id } }
}

/// Klockslag, dygn och ledig dag för en timme. Räknas ut en gång per timme, eftersom kalendern är långsam.
struct HourInfo {
    let h, day, month, offset: Int
    let off, offThursday: Bool
    private nonisolated(unsafe) static var known: [Int: HourInfo] = [:]
    private static let lock = NSLock()
    static func at(_ t: Date) -> HourInfo {
        let key = Int((t.timeIntervalSince1970 / 3600 + 1e-7).rounded(.down))
        lock.lock(); defer { lock.unlock() }
        if let i = known[key] { return i }
        if known.count > 5000 { known = [:] }
        let d = Date(timeIntervalSince1970: Double(key) * 3600), c = Day.calendar.dateComponents([.year, .month, .day, .hour], from: d)
        let i = HourInfo(h: c.hour!, day: (c.year! * 100 + c.month!) * 100 + c.day!, month: c.year! * 12 + c.month!, offset: Day.calendar.timeZone.isDaylightSavingTime(for: d) ? 1 : 0,
                         off: PowerFee.dayOff(d, thursday: false), offThursday: PowerFee.dayOff(d, thursday: true))
        known[key] = i
        return i
    }
}

/// Husets last i kW: den högsta (kl. 6–22) och nattens.
struct House: Equatable {
    var top = 5.0, night = 1.0
    /// Den angivna toppen var lägre än värmen och nattens 1 kW, och höjdes dit.
    var raised = false
    func load(_ h: Int) -> Double { h >= 22 || h < 6 ? min(night, top) : top }
}

/// Nätavgift, energiskatt och påslag hos ett nätbolag, i öre/kWh med moms. Samma som natAvgift i app.js.
struct GridFee: Equatable {
    /// Lägre energiskatt i norr, elpriset som andelen räknas på och ett vanligt påslag.
    static let north = 12.0, spot = 150.0, markup = 9.0, standard = 80.0
    /// E.ON Syd med 16 A och högst 8 000 kWh om året, 2026.
    static let eonSmall = 91.75
    let name: String
    let grid, tax: Double
    /// Andelen av elpriset i procent och den fasta delen av nätavgiften.
    let share, fixed: Double
    let quarterly: Bool
    var total: Double { ((grid + tax + Self.markup) * 10).rounded() / 10 }

    init?(_ n: Network?, area: Area?, now: Date) {
        guard let n, let nat = n.nat else { return nil }
        let i = Day.year(now) >= 2027 ? 1 : 0, m = Day.calendar.component(.month, from: now)
        var kr = nat[i]
        if n.id == "btea" { kr = m == 12 || m < 3 ? 5 : m == 3 || m == 11 ? 3.75 : 2.5 }
        if n.id == "eon", area == .SE4 { kr = 32.3 } // Syd. Stockholm och Nord har 26,3
        fixed = nat[i]
        share = n.andel?[i] ?? 0
        grid = kr + share / 100 * Self.spot
        tax = (i == 1 ? 45.25 : 45) - (n.id == "btea" || area == .SE1 ? Self.north : 0)
        name = n.namn
        quarterly = n.kvart == true
    }
    /// Förvalet när inget nätbolag är valt.
    static func standard(_ area: Area?) -> Double { standard - (area == .SE1 ? north : 0) }
    static func isStandard(_ v: Double) -> Bool { v == standard || v == standard - north }
}

/// Det som nätavgiften kostar utöver beloppet per kWh, i kr/kWh: den högre avgiften på dagtid (Nacka) och den del som följer elpriset (Växjö).
struct GridExtra: Codable, Equatable {
    /// Kr/kWh, från och till vilken timme på vardagar november–mars.
    var day: [Double]?
    /// Andel av elpriset, som 0,0932.
    var share = 0.0
    func kr(_ slot: Slot) -> Double {
        var out = share == 0 ? 0 : variable(slot.spot * 1.25)
        if let d = day {
            let i = HourInfo.at(slot.start), m = i.month % 12 == 0 ? 12 : i.month % 12
            if (m >= 11 || m <= 3) && !i.off && Double(i.h) >= d[1] && Double(i.h) < d[2] { out += d[0] }
        }
        return out
    }
    /// Skillnaden mot snittpriset som beloppet är räknat på. price: elpriset med moms i kr/kWh.
    func variable(_ price: Double) -> Double { share * (price - GridFee.spot / 100) }
}

/// Effekten som bilen laddar med. Laddtiden räknas på power. byHour är det som säkringen lämnar till bilen när huset drar som mest,
/// och används bara för månadens högsta timme i effektavgiften. Samma som kwTopp och bilensTimme i app.js.
struct Draw: Equatable {
    var power: Double
    var byHour: [Double]?
    func end(_ energy: Double, from start: Date) -> Date { start.addingTimeInterval(energy / power * 3600) }
    /// Senaste starten för att bli klar till end.
    func start(_ energy: Double, until end: Date) -> Date { end.addingTimeInterval(-energy / power * 3600) }
    /// Bilens kWh under en timme. part: så stor del av timmen som den laddar utan sänkning. room: från det att den börjar till timmens slut.
    /// Sänker lastbalanseringen effekten fortsätter laddningen längre in i timmen, och resten tas igen timmen efter.
    func hour(_ h: Int, part: Double, room: Double, rest: Double) -> (kwh: Double, rest: Double) {
        guard let byHour else { return (part * power, 0) }
        let most = min(power, byHour[h]) * room
        return (min(most, part * power + rest), max(0, part * power - most))
    }
}

/// Effektavgiften som gäller den här månaden, räknad som i sajtens app.js.
struct PowerFee {
    let parts: [Network.Part]
    let winter, allDay, weekdays, thursday, sameDay: Bool
    let peaks: Int
    let name, text: String
    let house: House
    /// Så många kW klarar huvudsäkringen, trefas med jämn belastning.
    let cap: Double
    /// Effektnivåerna i Göteborgs tidsindelade avtal.
    let levels: [Double]
    /// Laddningar i månaden med den egna körsträckan.
    var passes = Double.infinity
    /// Färre laddningar än topparna som räknas: då ger de bara en del av avgiften.
    var few: Bool { passes < (sameDay ? 1 : Double(max(1, peaks))) }
    /// Nästa månads pris och tider den sista dagen i månaden, för en laddning över månadsskiftet. Annars tom.
    private(set) var next: [PowerFee] = []
    let month: Int
    /// Tider i normaltid: 1 när sommartiden gäller. nil för bolag som följer klockan.
    private let shift: Int?

    init?(_ s: Settings, now: Date) {
        self.init(s, on: now)
        let tomorrow = Day.adding(1, to: now)
        if HourInfo.at(tomorrow).month != month { next = PowerFee(s, on: tomorrow).map { [$0] } ?? [] }
    }
    private init?(_ s: Settings, on now: Date) {
        guard s.wrongNetwork == nil else { return nil } // fel elområde: ingen avgift förrän nätbolaget stämmer
        month = HourInfo.at(now).month
        let m = Day.calendar.component(.month, from: now), year = Day.year(now)
        cap = s.fuse.map { $0 * 0.69 } ?? .infinity
        house = s.house
        winter = m >= 11 || m <= 3
        if s.network == Network.other, let kr = s.ownFee {
            parts = [.init(vinter: kr, sommar: kr, tider: [])]
            (allDay, weekdays, thursday, sameDay, peaks, name, levels, shift) = (false, false, false, false, 0, "", [], nil)
            text = Fmt.num(kr) + " kr/kW, hela dygnet"
        } else if let n = Network.find(s.network), !n.delar.isEmpty {
            let new = year >= 2027 ? n.nytt : nil
            let later = n.normaltid ? HourInfo.at(Day.start(now).addingTimeInterval(12 * 3600)).offset : 0
            parts = (new?.delar ?? n.delar).map { p in .init(vinter: p.vinter, sommar: p.sommar, tider: p.tider.map { $0.map { $0 + later } }) }
            (allDay, weekdays, thursday, sameDay, peaks, name) = (n.sommarHelaDygnet && !winter, n.vardag, n.skar, n.sammaDygn, n.n, n.namn)
            levels = n.nivaer ?? []
            shift = n.normaltid ? later : nil
            text = (new?.text ?? n.text) + " (\(new == nil ? 2026 : 2027), inkl. moms)"
        } else { return nil }
    }

    /// Kostar effekten något så här års?
    var applies: Bool { parts.contains { price($0) > 0 } || next.contains { $0.applies } }
    private func price(_ p: Network.Part) -> Double { winter ? p.vinter : p.sommar }

    /// En timme av ett laddpass: vilket dygn den ligger på, klockslaget, om det är en ledig dag och lasten i kW.
    struct Hour { let day, h: Int; let off: Bool; var load: Double; let nextMonth: Bool; let shift: Int? }

    /// Hur mycket passet höjer toppen varje dygn, för en del av avgiften och en fakturamånad. Samma regel som dygnToppar i app.js.
    private func tops(_ nr: Int, _ hours: [Hour], later: Bool) -> [Double] {
        guard let q = later ? next.first : self else { return [] }
        let p = q.parts[nr], price = q.price(p)
        guard price > 0 else { return [] }
        func covers(_ h: Int) -> Bool { q.allDay || p.covers(h) }
        var base = 0.0
        for h in 0..<24 where covers(h) { base = max(base, house.load(h)) }
        var out: [(key: Int, top: Double)] = []
        for (i, x) in hours.enumerated() {
            if !next.isEmpty && x.nextMonth != later { continue }
            var h = x.h
            if let a = q.shift, let b = x.shift { h = (x.h - b + a + 24) % 24 }
            guard covers(h), !(q.weekdays && !q.allDay && !p.tider.isEmpty && x.off) else { continue }
            let key = sameDay ? i : x.day, kr: Double = max(0, price * (min(x.load, cap) - base))
            if let j = out.firstIndex(where: { $0.key == key }) { out[j].top = max(out[j].top, kr) } else { out.append((key, kr)) }
        }
        return out.map(\.top)
    }

    /// Så mycket ökar avgiften i månaden. invoice: bara den ena fakturan över ett månadsskifte, 0 eller 1.
    private func sum(_ hours: [Hour], passes: Double, invoice: Int? = nil) -> Double {
        parts.indices.reduce(0) { total, nr in
            total + (invoice == 1 ? 0 : average(tops(nr, hours, later: false), passes)) + (invoice == 0 || next.isEmpty ? 0 : average(tops(nr, hours, later: true), passes))
        }
    }

    /// Snittet av månadens högsta dygnstoppar. Mellan två heltal laddningar räknas ett snitt av dem.
    private func average(_ days: [Double], _ passes: Double) -> Double {
        let sorted = days.sorted(by: >), n = Double(max(1, peaks))
        if passes >= n { return sorted.first ?? 0 }
        func with(_ count: Double) -> Double {
            var left = n, sum = 0.0
            for v in sorted { let k = min(count, left); sum += k * v; left -= k }
            return sum / n
        }
        let whole = passes.rounded(.down)
        return with(whole) + (passes - whole) * (with(whole + 1) - with(whole))
    }

    /// Timmarna i ett laddpass. Toppen är medeleffekten under en hel timme.
    func hours(from start: Date, to end: Date, _ draw: Draw) -> [Hour] {
        var out: [Hour] = []
        var t = start.floored(to: 3600), rest = 0.0
        while t < end.addingTimeInterval(-1) {
            let next = t.addingTimeInterval(3600), i = HourInfo.at(t), from = max(start, t)
            let x = draw.hour(i.h, part: min(end, next).timeIntervalSince(from) / 3600, room: next.timeIntervalSince(from) / 3600, rest: rest)
            rest = x.rest
            out.append(Hour(day: i.day, h: i.h, off: thursday ? i.offThursday : i.off, load: house.load(i.h) + x.kwh, nextMonth: i.month != month, shift: i.offset))
            t = next
        }
        return out
    }
    /// Ökningen av ett laddpass.
    func increase(from start: Date, to end: Date, _ draw: Draw, passes own: Double? = nil, invoice: Int? = nil) -> Double {
        sum(hours(from: start, to: end, draw), passes: own ?? passes, invoice: invoice)
    }
    func increase(from start: Date, to end: Date, power: Double) -> Double { increase(from: start, to: end, Draw(power: power)) }
    /// Vilken effektnivå i avtalet som passet behöver. 0 är den lägsta.
    func level(from start: Date, to end: Date, _ draw: Draw) -> Double {
        if levels.isEmpty { return 0 }
        let top = min(cap, hours(from: start, to: end, draw).reduce(house.top) { max($0, $1.load) })
        return Double(levels.filter { $0 < top - 0.01 }.count)
    }

    /// Samma sak för en laddning som börjar en viss timme en vanlig vardag, till exempel kl. 17. Som lastTimmar i app.js.
    func increase(startingAt hour: Int, energy: Double, _ draw: Draw) -> Double {
        var left = energy, rest = 0.0, out: [Hour] = []
        for k in 0..<48 where left > 1e-9 {
            let h = (hour + k) % 24, part = min(1, left / draw.power), x = draw.hour(h, part: part, room: 1, rest: rest)
            rest = x.rest
            left -= part * draw.power
            out.append(Hour(day: (hour + k) / 24, h: h, off: false, load: house.load(h) + x.kwh, nextMonth: hour + k >= 24, shift: nil))
        }
        return sum(out, passes: passes)
    }

    /// Avgiften i tiden för grafen: strong är tiderna med det högsta priset. Samma som avgiftTider i app.js.
    struct Time: Equatable { var start, end: Date; let strong: Bool }
    func times(_ slots: [Slot]) -> [Time] {
        var out: [(start: Date, end: Date, kr: Double)] = []
        for s in slots {
            let i = HourInfo.at(s.start), q = next.isEmpty || i.month == month ? self : next[0], off = q.thursday ? i.offThursday : i.off
            let kr = q.parts.reduce(0.0) { sum, p in sum + (q.allDay || p.tider.isEmpty || (!(q.weekdays && off) && p.covers(i.h)) ? q.price(p) : 0) }
            if let last = out.last, last.kr == kr, last.end == s.start { out[out.count - 1].end = s.end } else { out.append((s.start, s.end, kr)) }
        }
        let high = out.map(\.kr).max() ?? 0
        return out.filter { $0.kr > 0 }.map { Time(start: $0.start, end: $0.end, strong: $0.kr >= high) }
    }

    /// Lördag, söndag, röda dagar, julafton och nyårsafton. thursday: skärtorsdagen också.
    static func dayOff(_ d: Date, thursday: Bool) -> Bool {
        let c = Day.calendar.dateComponents([.year, .month, .day, .weekday], from: d)
        if c.weekday == 1 || c.weekday == 7 { return true }
        if [101, 106, 501, 606, 1224, 1225, 1226, 1231].contains(c.month! * 100 + c.day!) { return true }
        // Påskdagen (Gauss, gäller 1900–2099): långfredagen är två dagar före och annandagen dagen efter.
        let y = c.year!, a = y % 19, b = (19 * a + 24) % 30, e = (2 * (y % 4) + 4 * (y % 7) + 6 * b + 5) % 7
        var p = 22 + b + e
        if p == 57 || (p == 56 && b == 28 && a > 10) { p -= 7 }
        let march1 = Day.calendar.date(from: DateComponents(year: y, month: 3, day: 1))!
        let diff = Day.calendar.dateComponents([.day], from: march1, to: Day.start(d)).day! + 1 - p
        return diff == -2 || diff == 1 || diff == 39 || (thursday && diff == -3) // 39: Kristi himmelsfärd
    }
}

/// Dygnens snittpriser från sajtens data/elpris.json, för den som har månadspris.
struct MonthFile: Codable, Equatable {
    let start: String
    var SE1, SE2, SE3, SE4: [Double?]?

    /// Månadens snitt hittills i kr/kWh utan moms, som på sajten.
    func average(_ area: Area, prices: Prices?, now: Date) -> Double? {
        Self.average(row(area), start: start, prices: prices, now: now)
    }
    static func average(_ row: [Double?], start: String, prices: Prices?, now: Date) -> Double? {
        let p = start.split(separator: "-").compactMap { Int($0) }
        var values: [Double] = [], haveToday = false
        if p.count == 3, let first = Day.calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2])),
           let today = Day.calendar.dateComponents([.day], from: first, to: Day.start(now)).day {
            let from = today - Day.calendar.component(.day, from: now) + 1
            for i in max(0, from)..<max(0, from, today + 1) where i < row.count {
                if let v = row[i] { values.append(v / 100); if i == today { haveToday = true } }
            }
        }
        if !haveToday, let s = prices?.slots(on: now), !s.isEmpty { values.append(s.map(\.spot).reduce(0, +) / Double(s.count)) }
        return values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
    }

    private static let key = "manadspriser"
    static func cached() -> MonthFile? { Settings.store.data(forKey: key).flatMap { try? JSONDecoder().decode(MonthFile.self, from: $0) } }
    /// Hämtas högst var sjätte timme. Vid fel används den som redan finns.
    static func load(now: Date = Date()) async -> MonthFile? {
        let old = cached()
        if let old, now.timeIntervalSince1970 - Settings.store.double(forKey: key + "-tid") < 6 * 3600 { return old }
        guard let (data, response) = try? await URLSession.shared.data(from: URL(string: "https://www.elladda.nu/data/elpris.json")!),
              (response as? HTTPURLResponse)?.statusCode == 200, let new = try? JSONDecoder().decode(MonthFile.self, from: data) else { return old }
        Settings.store.set(data, forKey: key)
        Settings.store.set(now.timeIntervalSince1970, forKey: key + "-tid")
        return new
    }
}

extension Settings {
    /// 7,4 och 22 kW behöver 32 A. De går inte att välja när huvudsäkringen är mindre.
    var allowedBoxes: [Double] { (fuse ?? 63) < 32 ? Self.boxes.filter { $0 != 7.4 && $0 != 22 } : Self.boxes }
    /// Högsta egna laddeffekten som säkringen klarar, på de faser bilen använder. Samma regel som hogstEgen i app.js.
    var maxOwnKw: Double {
        guard let fuse else { return 400 }
        let car = chosenCar.map(version)
        let single = car?.acAlt.map { $0 <= 7.4 && abs(ownKw - $0) < 0.05 } ?? false
        return (fuse * Double(single ? 1 : car?.fas ?? 3) * 2.3).rounded() / 10
    }
    /// Sänker laddeffekten till det som huvudsäkringen klarar, och håller reda på vilken av bilens laddare som gäller.
    mutating func holdPower() {
        if !allowedBoxes.contains(box) { box = box == 22 ? 11 : 3.7 }
        if !ownPower || altCharger != car { altCharger = nil }
        guard ownPower else { return }
        if let alt = chosenCar?.acAlt, abs(ownKw - alt) < 0.05 { altCharger = car }
        ownKw = min(ownKw, maxOwnKw)
    }

    /// Nätbolagets avgifter, eller nil när inget är valt eller när det inte hör till elområdet.
    func grid(at now: Date = .now) -> GridFee? { wrongNetwork == nil ? GridFee(Network.find(network), area: area, now: now) : nil }
    /// Nätavgift, energiskatt och påslag i öre/kWh: det egna beloppet, nätbolagets eller ett ungefärligt snitt.
    func fees(at now: Date = .now) -> Double { ownFees ?? grid(at: now)?.total ?? GridFee.standard(area) }

    var feeNetwork: Bool { network == Network.other || Network.find(network)?.delar.isEmpty == false }
    /// Temperaturen som uppvärmningen räknas på, annars ungefär årssnittet i södra Sverige.
    var heatTemp: Int { winter == .off ? 7 : winter.temperature ?? (winter == .cold ? -10 : winter == .harsh ? -20 : 0) }
    var heatPower: Double { heating.map { h in h == .fjarr ? 0 : heatKw.flatMap { $0 > 0 ? $0 : nil } ?? h.kw(at: heatTemp) } ?? 0 }
    /// Husets last. Samma regler som husProfil i app.js.
    var house: House {
        let v = heatPower, night = 1 + v, own = feeNetwork ? houseKw.flatMap { $0 > 0 ? $0 : nil } : nil
        guard let own else { return House(top: 5 + v, night: night) }
        let top = v > 0 && (heatKw ?? 0) > 0 ? max(own, night) : own
        return House(top: top, night: min(night, top), raised: top > own)
    }
    /// Husets högsta effekt kan inte vara större än vad huvudsäkringen släpper igenom.
    var houseTooHigh: String? {
        guard feeNetwork, let fuse, let own = houseKw, own > fuse * 0.69 + 0.05 else { return nil }
        return "Husets högsta effekt på \(Fmt.num(own))\u{a0}kW är mer än en huvudsäkring på \(Int(fuse))\u{a0}A klarar, ca \(Fmt.num(fuse * 0.69))\u{a0}kW. Ett av värdena stämmer inte."
    }

    /// Nätbolaget och elområdet hör inte ihop: troligen har fel nätbolag blivit valt.
    var wrongNetwork: String? {
        guard let area, let n = Network.find(network), let omr = n.omr, omr != area.rawValue else { return nil }
        return "\(n.namn) har sitt elnät i \(omr), men du har valt \(area.rawValue). Kontrollera att nätbolaget stämmer."
    }

    /// Priset per kWh i kr med avgifter, för den som har samma pris dygnet runt. nil när det inte går att räkna än.
    func contractPrice(_ month: MonthFile?, prices: Prices?, now: Date) -> Double? {
        let fees = fees(at: now)
        switch contract {
        case .hour: return nil
        case .fixed: return fixedPrice.map { ($0 + fees) / 100 }
        case .month: return area.flatMap { month?.average($0, prices: prices, now: now) }.map { $0 * 1.25 + fees / 100 }
        }
    }
}
