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

    static let other = "annat"
    static let all: [Network] = {
        guard let url = Bundle.main.url(forResource: "natbolag", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([Network].self, from: data)) ?? []
    }()
    static func find(_ id: String?) -> Network? { all.first { $0.id == id } }
}

/// Effektavgiften som gäller den här månaden. Samma antaganden som på sajten: huset drar som mest 5 kW och 1 kW kl. 22–06.
struct PowerFee {
    let parts: [Network.Part]
    let winter, allDay, weekdays, thursday, sameDay: Bool
    let peaks: Int
    let name, text: String
    /// Så många kW klarar huvudsäkringen, trefas med jämn belastning.
    let cap: Double
    /// Laddningar i månaden med den egna körsträckan.
    var passes = Double.infinity
    /// Färre laddningar än topparna som räknas: då ger de bara en del av avgiften.
    var few: Bool { passes < (sameDay ? 1 : Double(max(1, peaks))) }
    /// Nästa månads pris och tider den sista dagen i månaden, för en laddning över månadsskiftet. Annars tom.
    private(set) var next: [PowerFee] = []
    private let month: Int

    init?(_ s: Settings, now: Date) {
        self.init(s, on: now)
        let tomorrow = Day.adding(1, to: now)
        if Day.calendar.component(.month, from: tomorrow) != month { next = PowerFee(s, on: tomorrow).map { [$0] } ?? [] }
    }
    private init?(_ s: Settings, on now: Date) {
        guard s.powerFee, s.wrongNetwork == nil else { return nil } // fel elområde: ingen avgift förrän nätbolaget stämmer
        month = Day.calendar.component(.month, from: now)
        let year = Day.year(now)
        cap = s.fuse.map { $0 * 0.69 } ?? .infinity
        winter = month >= 11 || month <= 3
        if s.network == Network.other, let kr = s.ownFee {
            parts = [.init(vinter: kr, sommar: kr, tider: [])]
            (allDay, weekdays, thursday, sameDay, peaks, name) = (false, false, false, false, 0, "")
            text = Fmt.num(kr) + " kr/kW, hela dygnet"
        } else if let n = Network.find(s.network), !n.delar.isEmpty {
            let new = year >= 2027 ? n.nytt : nil
            let later = n.normaltid && Day.calendar.timeZone.isDaylightSavingTime(for: Day.start(now).addingTimeInterval(12 * 3600)) ? 1 : 0
            parts = (new?.delar ?? n.delar).map { p in .init(vinter: p.vinter, sommar: p.sommar, tider: p.tider.map { $0.map { $0 + later } }) }
            (allDay, weekdays, thursday, sameDay, peaks, name) = (n.sommarHelaDygnet && !winter, n.vardag, n.skar, n.sammaDygn, n.n, n.namn)
            text = (new?.text ?? n.text) + " (\(new == nil ? 2026 : 2027), inkl. moms)"
        } else { return nil }
    }

    /// Kostar effekten något så här års?
    var applies: Bool { parts.contains { price($0) > 0 } || next.contains { $0.applies } }
    private func price(_ p: Network.Part) -> Double { winter ? p.vinter : p.sommar }
    private func covers(_ p: Network.Part, _ h: Int) -> Bool { allDay || p.covers(h) }
    static func house(_ h: Int) -> Double { h >= 22 || h < 6 ? 1 : 5 }

    /// En timme av ett laddpass: vilket dygn den ligger på, klockslaget, om det är en ledig dag och lasten i kW.
    private struct Hour { let day, h: Int; let off: Bool; let load: Double; let nextMonth: Bool }

    /// Så mycket ökar avgiften i månaden. Varje dygn ger en topp, så ett pass över midnatt kan ge två. Samma regel som toppOkning i app.js.
    private func sum(_ hours: [Hour]) -> Double {
        parts.indices.reduce(0) { total, nr in
            var tops: [Int: Double] = [:]
            for (i, x) in hours.enumerated() {
                // En timme efter månadsskiftet räknas med nästa månads pris och tider.
                let fee = x.nextMonth ? next.first ?? self : self, p = fee.parts[nr]
                guard fee.price(p) > 0, fee.covers(p, x.h), !(fee.weekdays && !fee.allDay && !p.tider.isEmpty && x.off) else { continue }
                let base = (0..<24).filter { fee.covers(p, $0) }.map(Self.house).max() ?? 0, key = sameDay ? i : x.day
                tops[key] = max(tops[key] ?? 0, fee.price(p) * (min(cap, x.load) - base))
            }
            return total + average(Array(tops.values))
        }
    }

    /// Snittet av månadens högsta dygnstoppar. Mellan två heltal laddningar räknas ett snitt av dem.
    private func average(_ days: [Double]) -> Double {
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

    /// Ökningen av ett laddpass. Toppen är medeleffekten under en hel timme.
    func increase(from start: Date, to end: Date, power: Double) -> Double {
        var hours: [Hour] = []
        var t = start.floored(to: 3600)
        while t < end.addingTimeInterval(-1) {
            let next = t.addingTimeInterval(3600), h = Day.hour(t)
            let part: Double = min(end, next).timeIntervalSince(max(start, t)) / 3600
            let day = Int(Day.start(t).timeIntervalSince1970), off = weekdays && Self.dayOff(t, thursday: thursday)
            hours.append(Hour(day: day, h: h, off: off, load: Self.house(h) + part * power, nextMonth: Day.calendar.component(.month, from: t) != month))
            t = next
        }
        return sum(hours)
    }

    /// Samma sak för en laddning som börjar en viss timme en vanlig vardag, till exempel kl. 17.
    func increase(startingAt hour: Int, hours: Double, power: Double) -> Double {
        let count = min(48, Int(hours.rounded(.up)))
        return sum((0..<count).map { i in
            let h = (hour + i) % 24, part: Double = min(1, hours - Double(i))
            return Hour(day: (hour + i) / 24, h: h, off: false, load: Self.house(h) + part * power, nextMonth: hour + i >= 24)
        })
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
        let row = [Area.SE1: SE1, .SE2: SE2, .SE3: SE3, .SE4: SE4][area] ?? nil
        return Self.average(row ?? [], start: start, prices: prices, now: now)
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
    /// Huvudsäkringen räknas bara när dess val syns: med effektavgiften på och ett nätbolag som tar den.
    var activeFuse: Double? { powerFee && (network == Network.other || Network.find(network)?.delar.isEmpty == false) ? fuse : nil }
    /// 7,4 och 22 kW behöver 32 A. De går inte att välja när huvudsäkringen är mindre.
    var allowedBoxes: [Double] { (activeFuse ?? 63) < 32 ? Self.boxes.filter { $0 != 7.4 && $0 != 22 } : Self.boxes }
    /// Högsta egna laddeffekten som säkringen klarar, på de faser bilen använder. Samma regel som hogstEgen i app.js.
    var maxOwnKw: Double {
        guard let fuse = activeFuse else { return 400 }
        let car = chosenCar
        let single = car?.acAlt.map { $0 <= 7.4 && abs(ownKw - $0) < 0.05 } ?? false
        return (fuse * Double(single ? 1 : car?.fas ?? 3) * 2.3).rounded() / 10
    }
    /// Sänker laddeffekten till det som huvudsäkringen klarar.
    mutating func holdPower() {
        if !allowedBoxes.contains(box) { box = box == 22 ? 11 : 3.7 }
        if ownPower { ownKw = min(ownKw, maxOwnKw) }
    }

    /// Nätbolaget och elområdet hör inte ihop: troligen har fel nätbolag blivit valt.
    var wrongNetwork: String? {
        guard powerFee, let area, let n = Network.find(network), let omr = n.omr, omr != area.rawValue else { return nil }
        return "\(n.namn) har sitt elnät i \(omr), men du har valt \(area.rawValue). Kontrollera att nätbolaget stämmer."
    }

    /// Priset per kWh i kr med avgifter, för den som har samma pris dygnet runt. nil när det inte går att räkna än.
    func contractPrice(_ month: MonthFile?, prices: Prices?, now: Date) -> Double? {
        switch contract {
        case .hour: return nil
        case .fixed: return fixedPrice.map { ($0 + fees) / 100 }
        case .month: return area.flatMap { month?.average($0, prices: prices, now: now) }.map { $0 * 1.25 + fees / 100 }
        }
    }
}
