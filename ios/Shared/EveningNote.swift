import Foundation

/// Texten i kvällsnotisen: när bilen ska laddas i natt och vad det kostar.
struct EveningNote: Equatable {
    /// Notisen kommer kl. 19, svensk tid, när morgondagens priser finns.
    static let hour = 19
    /// Så många kvällar i förväg som notiser läggs in. Öppnas inte appen på en vecka slutar de komma.
    static let evenings = 7
    /// Skickas när telefonen inte har hunnit hämta morgondagens priser.
    static let fallback = EveningNote(title: "När ska bilen ladda i natt?", body: "Öppna Elladda, så räknar appen ut den billigaste tiden.")
    let title, body: String

    private init(title: String, body: String) { (self.title, self.body) = (title, body) }
    /// nil när morgondagens priser saknas eller inte räcker hela laddningen.
    init?(_ s: Settings, prices: Prices, at time: Date) {
        guard s.contract == .hour, prices.area == s.area, prices.hasTomorrow, Day.same(prices.day, time), let car = s.chosenCar,
              case let .timed(when, cost) = Advice(s, car: car, prices: prices, month: nil, now: time) else { return nil }
        let price = "\(car.isCustom ? "Din bil" : car.name) från \(Fmt.num(s.from, 0)) till \(Fmt.num(s.to, 0))\u{a0}% kostar ca \(Fmt.kr(cost))."
        if when == "nu" { self.init(title: "Ladda bilen nu", body: price) }
        else if when.hasPrefix("om du") { self.init(title: "Ladda bilen nu", body: "Det är billigast \(when). " + price) }
        else { self.init(title: "Ladda \(when)", body: price) }
    }

    static func time(on day: Date) -> Date { Day.calendar.date(bySettingHour: hour, minute: 0, second: 0, of: Day.start(day)) ?? Day.start(day).addingTimeInterval(Double(hour) * 3600) }

    /// De kommande kvällarnas notiser. busy: en laddning som man redan har startat eller lagt in är klar då, och den kvällen behövs ingen notis.
    static func plan(_ s: Settings, prices: Prices?, busy: Date?, now: Date) -> [(time: Date, note: EveningNote)] {
        guard s.evening, s.contract == .hour, s.area != nil, s.chosenCar != nil else { return [] }
        return (0..<evenings).compactMap { n in
            let t = time(on: Day.adding(n, to: now))
            guard t > now, busy.map({ $0 <= t }) ?? true else { return nil }
            return (t, prices.flatMap { EveningNote(s, prices: $0, at: t) } ?? fallback)
        }
    }

    /// När telefonen tidigast ska hämta priser i bakgrunden: kl. 13.15, och oftare på eftermiddagen tills de har kommit.
    static func nextFetch(hasTomorrow: Bool, now: Date) -> Date {
        func at(_ day: Date) -> Date { Day.start(day).addingTimeInterval(13.25 * 3600) }
        let today = at(now)
        if now < today { return today }
        let retry = now.addingTimeInterval(1200)
        return !hasTomorrow && retry < time(on: now) ? retry : at(Day.adding(1, to: now))
    }
}
