import Foundation

/// Svenska datum. Elpriserna gäller svensk tid, även om telefonen är inställd på något annat.
enum Day {
    static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Europe/Stockholm")!
        c.locale = Locale(identifier: "sv_SE")
        return c
    }()
    static func year(_ d: Date) -> Int { calendar.component(.year, from: d) }
    static func hour(_ d: Date) -> Int { calendar.component(.hour, from: d) }
    static func same(_ a: Date, _ b: Date) -> Bool { calendar.isDate(a, inSameDayAs: b) }
    static func start(_ d: Date) -> Date { calendar.startOfDay(for: d) }
    static func adding(_ n: Int, to d: Date) -> Date { calendar.date(byAdding: .day, value: n, to: start(d))! }
    /// "2026-12-27"
    static func iso(_ d: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    static func clock(_ d: Date) -> String {
        let c = calendar.dateComponents([.hour, .minute], from: d)
        return String(format: "%02d:%02d", c.hour!, c.minute!)
    }
    /// "idag", "i kväll", "i natt" eller "imorgon".
    static func word(_ d: Date, now: Date) -> String {
        let h = hour(d)
        if same(d, now) { return h >= 18 ? "i kväll" : h < 7 && hour(now) < 7 ? "i natt" : "idag" }
        if same(d, adding(1, to: now)) { return h < 7 ? "i natt" : "imorgon" }
        return iso(d)
    }
}

enum Fmt {
    /// En för varje antal decimaler: att skapa dem är långsamt, och sidan skriver många tal varje gång den ritas.
    private static let formatters: [[NumberFormatter]] = (0...2).map { min in (0...2).map { max in
        let f = NumberFormatter()
        f.locale = Locale(identifier: "sv_SE")
        f.numberStyle = .decimal
        f.roundingMode = .halfUp
        f.maximumFractionDigits = max
        f.minimumFractionDigits = Swift.min(min, max)
        return f
    } }
    private static func number(_ v: Double, min: Int, max: Int) -> String {
        guard v.isFinite else { return "–" }
        let s = formatters[min][max].string(from: NSNumber(value: v)) ?? "–"
        return s == "\u{2212}0" || s == "-0" ? "0" : s
    }
    static func num(_ v: Double, _ decimals: Int = 1) -> String { number(v, min: 0, max: decimals) }
    /// Under 100 kr med ören, däröver hela kronor.
    static func kr(_ v: Double) -> String {
        let v = abs(v) < 0.005 ? 0 : v, d = abs(v) < 100 ? 2 : 0
        return number(v, min: d, max: d) + "\u{a0}kr"
    }
    static func extra(_ v: Double) -> String { v.truncatingRemainder(dividingBy: 1) == 0 ? num(v, 0) + "\u{a0}kr" : kr(v) }
    static func ore(_ v: Double) -> String { num(v, 0) + "\u{a0}öre" }

    static func minutes(_ hours: Double) -> Int { hours > 0 ? max(1, Int((hours * 60 + 1e-4).rounded())) : 0 }
    static func duration(_ hours: Double) -> String {
        let m = minutes(hours)
        return m < 60 ? "\(m)\u{a0}min" : m % 60 == 0 ? "\(m / 60)\u{a0}h" : "\(m / 60)\u{a0}h\u{a0}\(m % 60)\u{a0}min"
    }
    /// Sluttiden är starttiden plus laddtiden i hela minuter, så att den stämmer med duration.
    static func end(_ end: Date, from start: Date) -> Date {
        start.floored(to: 60).addingTimeInterval(Double(minutes(end.timeIntervalSince(start) / 3600)) * 60)
    }
    /// Ett bestämt klockslag. Starten räknas från hel minut, annars kan 07:30 visas som 07:29.
    static func until(_ last: Date, from exact: Date, now: Date) -> String {
        let start = exact.floored(to: 60), e = end(last, from: start)
        return (Day.same(e.addingTimeInterval(-0.001), start) ? "" : Day.word(e, now: now) + " ") + "kl. " + Day.clock(e)
    }
    /// "i kväll kl. 21:30 – imorgon kl. 08:15", eller "om du börjar senast kl. 02:15" när tiden redan pågår.
    static func span(_ s: Span, now: Date) -> String {
        let e = until(s.end, from: s.start, now: now)
        if s.start <= now.addingTimeInterval(1) { return "om du börjar senast " + until(s.latest, from: now, now: now) }
        return Day.word(s.start, now: now) + " kl. " + Day.clock(s.start) + (e.hasPrefix("kl. ") ? "–" + e.dropFirst(4) : "\u{a0}– " + e)
    }
    static func run(_ r: Run, now: Date) -> String {
        r.start <= now.addingTimeInterval(1) ? "nu" : Day.word(r.start, now: now) + " kl. " + Day.clock(r.start) + "–" + last(r, now: now)
    }
    /// "05:12", eller "imorgon 12:42" när passet är så långt att dagen annars kan missförstås. Som passText i app.js.
    static func last(_ r: Run, now: Date) -> String {
        let e = end(r.end, from: r.start)
        return (e.timeIntervalSince(r.start) >= 43200 && !Day.same(e.addingTimeInterval(-0.001), r.start) ? Day.word(e, now: now) + " " : "") + Day.clock(e)
    }
}
