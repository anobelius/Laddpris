import XCTest
@testable import Elladda

/// Appen ska ge samma svar som sajten. Facit skrivs av ios/scripts/bilar.js med sajtens egen kod.
final class FacitTests: XCTestCase {
    struct Facit: Decodable {
        struct Serie: Decodable { let today: String; let start: [Double]; let spot: [Double] }
        struct Pass: Decodable { let cost, start, end: Double }
        struct Tid: Decodable { let start, end, latest, extra: Double; let text, extraText: String }
        struct Fall: Decodable {
            let serie: Int; let now: Double; let car: String; let box, fees: Double; let vinter: Winter
            let from, to, power, energy: Double; let nu, best: Pass?; let span: Tid?
            let tid: String; let kostnad: String?; let perMil: Double; let rackvidd: String
        }
        struct Extra: Decodable {
            let omr: Area; let forluster: Bool; let mil: Double; let serie: Int; let now: Double; let bil: String; let batteri, box: Double; let egen: Bool; let fees: Double; let eget: Double?; let vinter: Winter
            let from, to: Double; let avtal: Contract; let fast: Double; let bolag: String; let sakring: Double?; let egenAvgift, power, energy: Double
            let best, lika, dyrast: Pass?; let avgift, avgiftNu, fran17, fran22: Double; let span: Kort?; let avtalspris: Double?
            let varme: Heating?; let varmeKw, hus: Double?; let klar: String?; let sen, ver, forHogt: Bool; let frist: Double?; let tider: [Avgiftstid]
        }
        struct Smart: Decodable { let kwh, power, pris: Double }
        struct Nat: Decodable { let bolag: String; let omr: Area; let dag: String; let nat, skatt, summa: Double }
        struct Plats: Decodable { let lat, lon: Double; let omr: Area; let km, nara: Double }
        struct Avgiftstid: Decodable { let start, end, level: Double }
        struct Kort: Decodable { let start, end: Double }
        let serier: [Serie]; let cases: [Fall]; let manad: MonthFile; let extra: [Extra]; let smart: [Smart]; let platser: [Plats]; let natavgifter: [Nat]
    }

    /// Elavtal, effektavgift, egen laddeffekt och annan bil.
    func testAvtalOchEffektavgift() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "facit", withExtension: "json"))
        let facit = try JSONDecoder().decode(Facit.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(facit.extra.count, 100)
        let days = facit.serier.map { Array($0.spot.prefix(96)) }
        for f in facit.smart { XCTAssertEqual(MonthCost.smart(days, kwhPerDay: f.kwh, power: f.power) ?? 0, f.pris, accuracy: 1e-9) }
        for f in facit.natavgifter {
            let p = f.dag.split(separator: "-").compactMap { Int($0) }, now = try XCTUnwrap(Day.calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 9)))
            let g = try XCTUnwrap(GridFee(Network.find(f.bolag), area: f.omr, now: now)), id = "\(f.bolag) \(f.omr) \(f.dag)"
            XCTAssertEqual(g.grid, f.nat, accuracy: 1e-9, id); XCTAssertEqual(g.tax, f.skatt, accuracy: 1e-9, id); XCTAssertEqual(g.total, f.summa, accuracy: 1e-9, id)
        }
        func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
        for (i, f) in facit.extra.enumerated() {
            let serie = facit.serier[f.serie], now = date(f.now), id = "\(i) \(f.bil) \(f.bolag) \(serie.today)"
            let slots = zip(serie.start, serie.spot).map { Slot(start: date($0), end: date($0 + 9e5), spot: $1) }
            var s = Settings()
            s.area = f.omr; s.car = f.bil; s.battery = f.batteri; s.ownFees = f.eget; s.losses = f.forluster; s.winter = f.vinter; s.foundTemp = f.vinter.temperature; s.from = f.from; s.to = f.to
            if f.egen { s.ownPower = true; s.ownKw = f.box } else { s.box = f.box }
            s.contract = f.avtal; s.fixedPrice = f.fast; s.network = f.bolag; s.ownFee = f.egenAvgift; s.fuse = f.sakring; s.mil = f.mil
            s.heating = f.varme; s.heatKw = f.varmeKw; s.houseKw = f.hus; s.altCharger = f.ver ? f.bil : nil
            s.ready = f.klar.map { let p = $0.split(separator: ":").compactMap { Int($0) }; return p[0] * 60 + p[1] }
            // Valen ska överleva att sparas och läsas igen.
            XCTAssertEqual(try JSONDecoder().decode(Settings.self, from: JSONEncoder().encode(s)), s, id)
            let c = Charge(car: try XCTUnwrap(s.chosenCar), settings: s, now: now), left = slots.filter { $0.end > now }
            XCTAssertEqual(c.fees, f.fees, accuracy: 1e-9, id)
            XCTAssertEqual(c.power, f.power, accuracy: 1e-9, id)
            XCTAssertEqual(c.energy, f.energy, accuracy: 1e-9, id)
            let ready = Ready(s.ready, charge: c, now: now), end = ready?.late == true ? nil : ready?.at
            XCTAssertEqual(ready?.at, f.frist.map(date), id)
            XCTAssertEqual(ready?.late ?? false, f.sen, id)
            if s.feeNetwork { XCTAssertEqual(s.houseTooHigh != nil, f.forHogt, id) }
            let best = c.cheapest(left, now: now, deadline: end, onlyNow: f.sen), span = f.sen ? nil : c.span(left, now: now, best: best, deadline: end)
            // Fast pris och månadspris: bara nätavgiften skiljer tiderna åt.
            if f.avtal != .hour {
                var even = c
                even.flat = true
                let run = even.cheapest(left, now: now, deadline: end, onlyNow: f.sen)
                XCTAssertEqual(run == nil, f.lika == nil, id)
                if let run, let l = f.lika { XCTAssertEqual(run.start.timeIntervalSince(date(l.start)), 0, accuracy: 0.01, id) }
            }
            let dear = c.dearest(left, now: now)
            XCTAssertEqual(dear?.cost ?? 0, f.dyrast?.cost ?? 0, accuracy: 1e-6, id)
            let times = PowerFee(s, now: now)?.times(left) ?? []
            XCTAssertEqual(times.count, f.tider.count, id)
            for (a, b) in zip(times, f.tider) { XCTAssertTrue(a.start == date(b.start) && a.end == date(b.end) && a.strong == (b.level == 1), id) }
            XCTAssertEqual(best == nil, f.best == nil, id)
            if let best, let b = f.best {
                XCTAssertEqual(best.cost, b.cost, accuracy: 1e-6, id)
                XCTAssertEqual(best.start.timeIntervalSince(date(b.start)), 0, accuracy: 0.01, id)
                XCTAssertEqual(best.fee, f.avgift, accuracy: 1e-6, id)
            }
            XCTAssertEqual(c.run(left, at: now)?.fee ?? 0, f.avgiftNu, accuracy: 1e-6, id)
            XCTAssertEqual(c.fee?.increase(startingAt: 17, energy: c.energy, c.draw) ?? 0, f.fran17, accuracy: 1e-6, id)
            XCTAssertEqual(c.fee?.increase(startingAt: 22, energy: c.energy, c.draw) ?? 0, f.fran22, accuracy: 1e-6, id)
            XCTAssertEqual(span == nil, f.span == nil, id)
            if let span, let t = f.span {
                XCTAssertEqual(span.start.timeIntervalSince(date(t.start)), 0, accuracy: 0.01, id)
                XCTAssertEqual(span.end.timeIntervalSince(date(t.end)), 0, accuracy: 0.01, id)
            }
            let prices = Prices(area: f.omr, slots: slots, day: Day.start(now), hasTomorrow: true, fetched: now)
            let price = s.contractPrice(facit.manad, prices: prices, now: now)
            XCTAssertEqual(price == nil, f.avtalspris == nil, id)
            XCTAssertEqual(price ?? 0, f.avtalspris ?? 0, accuracy: 1e-9, id)
        }
    }

    func testSammaSvarSomSajten() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "facit", withExtension: "json"))
        let facit = try JSONDecoder().decode(Facit.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(facit.cases.count, 100)
        func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
        for (i, f) in facit.cases.enumerated() {
            let serie = facit.serier[f.serie], car = try XCTUnwrap(Car.find(f.car)), now = date(f.now), id = "\(i) \(f.car)"
            let slots = zip(serie.start, serie.spot).map { Slot(start: date($0), end: date($0 + 9e5), spot: $1) }
            let c = Charge(car: car, box: f.box, fees: f.fees, winter: f.vinter, from: f.from, to: f.to)
            XCTAssertEqual(c.power, f.power, accuracy: 1e-9, id)
            XCTAssertEqual(c.energy, f.energy, accuracy: 1e-9, id)
            XCTAssertEqual(c.gridPerMil, f.perMil, accuracy: 1e-9, id)
            XCTAssertEqual(Fmt.duration(c.hours).replacingOccurrences(of: "\u{a0}", with: " "), f.tid, id)
            XCTAssertEqual(Fmt.num(car.kwh / (car.mil * f.vinter.use(car)), 0), f.rackvidd, id)
            func same(_ a: Run?, _ b: Facit.Pass?) {
                XCTAssertEqual(a == nil, b == nil, id)
                guard let a, let b else { return }
                XCTAssertEqual(a.cost, b.cost, accuracy: 1e-6, id)
                XCTAssertEqual(a.start.timeIntervalSince(date(b.start)), 0, accuracy: 0.01, id)
                XCTAssertEqual(a.end.timeIntervalSince(date(b.end)), 0, accuracy: 0.01, id)
            }
            let best = c.cheapest(slots, now: now), span = c.span(slots, now: now, best: best)
            same(c.run(slots, at: now), f.nu)
            same(best, f.best)
            if let best { XCTAssertEqual(Fmt.kr(best.cost), f.kostnad, id) }
            XCTAssertEqual(span == nil, f.span == nil, id)
            if let span, let t = f.span {
                XCTAssertEqual(span.start.timeIntervalSince(date(t.start)), 0, accuracy: 0.01, id)
                XCTAssertEqual(span.end.timeIntervalSince(date(t.end)), 0, accuracy: 0.01, id)
                XCTAssertEqual(span.latest.timeIntervalSince(date(t.latest)), 0, accuracy: 0.01, id)
                XCTAssertEqual(Fmt.span(span, now: now), t.text, id)
                XCTAssertEqual(Fmt.extra(span.extra), t.extraText, id)
            }
        }
    }

    /// Texterna i widgeten och från Siri.
    func testRadOchElpris() throws {
        let start = try XCTUnwrap(Day.calendar.date(from: DateComponents(year: 2026, month: 12, day: 27)))
        // Billigt kl. 01–05 i morgon natt, annars 80 öre. Minuspris kl. 03.
        func prices(_ days: Int) -> Prices {
            let slots = (0..<days * 24).map { (i: Int) -> Slot in
                let t = start.addingTimeInterval(Double(i) * 3600)
                let spot: Double = i == 27 ? -0.08 : i >= 25 && i < 29 ? 0.08 : 0.8
                return Slot(start: t, end: t.addingTimeInterval(3600), spot: spot)
            }
            return Prices(area: .SE3, slots: slots, day: start, hasTomorrow: days > 1, fetched: start)
        }
        let now = start.addingTimeInterval(20.5 * 3600), car = Car.custom(kwh: 60)
        var s = Settings()
        s.car = car.id
        let text = Advice(s, car: car, prices: prices(2), month: nil, now: now).spoken(car: car)
        XCTAssertTrue(text.contains("i natt kl. 01:00–"))
        XCTAssertTrue(text.contains("din bil"))
        s.contract = .fixed
        XCTAssertEqual(Advice(s, car: car, prices: prices(2), month: nil, now: now), .missing("Fyll i ditt elpris i appen."))
        s.fixedPrice = 100
        XCTAssertEqual(Advice(s, car: car, prices: prices(2), month: nil, now: now), .flat(cost: 40 * 1.8))
        let two = try XCTUnwrap(PriceHours(prices(2), now: now)), one = try XCTUnwrap(PriceHours(prices(1), now: now))
        XCTAssertEqual(two.hours.count, 24)
        XCTAssertEqual(two.hours[0].start, two.current)
        XCTAssertEqual(two.now, 100, accuracy: 1e-9)
        XCTAssertEqual(two.low.start, start.addingTimeInterval(27 * 3600))
        XCTAssertTrue(two.spoken(now: now, area: .SE3).contains("i natt kl. 03:00"))
        XCTAssertEqual(one.hours.count, 24)
        XCTAssertEqual(one.hours[0].start, start)
        XCTAssertTrue(PriceHours(prices(1), now: start.addingTimeInterval(30 * 3600)) == nil)
    }

    func testLaddstationer() {
        let all = StationStore.local()
        XCTAssertGreaterThan(all.count, 3000)
        XCTAssertTrue(all.allSatisfy { (54...70).contains($0.lat) && (10...25).contains($0.lon) && !$0.name.isEmpty })
        XCTAssertTrue(all.contains { $0.fast && $0.maxKw >= 50 })
        XCTAssertEqual(Station.text(meters: 444), "440 m")
        XCTAssertEqual(Station.text(meters: 2540), "2,5 km")
    }

    /// Alla stationer ska finnas i exakt en grupp på varje zoomnivå, och ingen får försvinna när man zoomar in.
    func testGrupper() {
        let all = StationStore.local()
        var groups = StationGroups(all)
        for level in 0...20 {
            let ids = groups.at(level).flatMap { $0.members.map(\.id) }
            XCTAssertEqual(ids.count, all.count, "nivå \(level)")
            XCTAssertEqual(Set(ids).count, all.count, "nivå \(level)")
            let c = groups.at(level).map(\.center), smallest = pow(2, Double(level)) * 88 * 0.6
            let tight = c.count > 400 ? false : c.indices.contains { i in c[..<i].contains { hypot($0.x - c[i].x, $0.y - c[i].y) < smallest - 1 } }
            XCTAssertFalse(tight, "nivå \(level)")
            XCTAssertEqual(Set(groups.at(level).map(\.key)).count, groups.at(level).count, "nivå \(level)")
        }
        XCTAssertLessThan(groups.at(14).count, 200)
        XCTAssertGreaterThan(groups.at(3).count, 2000)
    }

    /// Temperaturen från SMHI: timmen närmast nu, avrundad till hela grader.
    func testTemperatur() throws {
        let json = #"{"timeSeries":[{"time":"2026-12-27T20:00:00Z","data":{"air_temperature":-3.6}},{"time":"2026-12-27T21:00:00Z","data":{"air_temperature":-4.5}},{"time":"2026-12-27T22:00:00Z","data":{}}]}"#
        let now = Date(timeIntervalSince1970: 1_798_405_800) // kl. 21:10 UTC
        XCTAssertEqual(try SMHI.parse(Data(json.utf8), now: now), -4)
        XCTAssertEqual(try SMHI.parse(Data(json.utf8), now: now.addingTimeInterval(86400)), nil)
        XCTAssertEqual(Winter(temperature: -4).name, "\u{2212}4\u{a0}°C")
        XCTAssertEqual(Winter(rawValue: "t-4"), Winter(temperature: -4))
        XCTAssertTrue(Winter(rawValue: "txx") == nil)
    }

    /// Flera sparade bilar: ordningen ska vara densamma när man byter.
    func testFleraBilar() {
        var s = Settings()
        s.car = "a" // vald i en äldre version, utan garage
        XCTAssertEqual(s.myCars, ["a"])
        s.add("b"); XCTAssertEqual(s.myCars, ["a", "b"]); XCTAssertEqual(s.car, "b")
        s.choose("a"); XCTAssertEqual(s.myCars, ["a", "b"]); XCTAssertEqual(s.car, "a")
        s.choose("c"); XCTAssertEqual(s.myCars, ["c", "b"]); XCTAssertEqual(s.car, "c")
        s.add("d"); s.add("e"); XCTAssertEqual(s.myCars, ["c", "b", "d"]); XCTAssertEqual(s.car, "d")
        s.removeCar(); XCTAssertEqual(s.myCars, ["c", "b"]); XCTAssertEqual(s.car, "c")
        s.removeCar(); s.removeCar(); XCTAssertEqual(s.myCars, []); XCTAssertNil(s.car)
        s.choose("f"); XCTAssertEqual(s.myCars, ["f"])
    }

    /// Laddningen som följs: samma kostnad som rådet, och besparingen räknas mot kl. 17.
    func testLaddningen() throws {
        let day = Day.start(ISO8601DateFormatter().date(from: "2026-12-27T12:00:00Z")!)
        // 200 öre på dagen och 100 öre kl. 00–06 och 22–24, i två dygn, utan moms.
        let slots = (0..<192).map { i -> Slot in
            let t = day.addingTimeInterval(Double(i) * 900), h = Day.hour(t)
            return Slot(start: t, end: t.addingTimeInterval(900), spot: h < 6 || h >= 22 ? 1 : 2)
        }
        var s = Settings(); s.box = 11; s.ownFees = 0
        let car = try XCTUnwrap(Car.find("volvo-ex30-extended-range")), c = Charge(car: car, settings: s, now: day)
        let start = Day.adding(1, to: day).addingTimeInterval(1800)
        let x = try XCTUnwrap(ChargeSession(charge: c, settings: s, area: .SE3, start: start, slots: slots, flat: nil))
        XCTAssertTrue(x.complete)
        XCTAssertEqual(x.cost, try XCTUnwrap(c.run(slots, at: start)).cost, accuracy: 1e-9)
        XCTAssertEqual(x.cost(start), 0); XCTAssertEqual(x.level(x.end), 80, accuracy: 1e-9)
        let half = start.addingTimeInterval(c.hours * 1800)
        XCTAssertEqual(x.cost(half), x.cost / 2, accuracy: 1e-6)
        // Efter midnatt jämförs med kvällen före.
        XCTAssertEqual(Day.clock(x.evening), "17:00"); XCTAssertTrue(Day.same(x.evening, day)); XCTAssertEqual(x.days.count, 2)
        let r = try XCTUnwrap(x.record(slots))
        XCTAssertEqual(try XCTUnwrap(r.saved), try XCTUnwrap(c.run(slots, at: x.evening)).cost - x.cost, accuracy: 1e-6)
        XCTAssertGreaterThan(try XCTUnwrap(r.saved), 1)
        XCTAssertNil(x.record(Array(slots.suffix(96))))
        let stop = x.stopped(at: half)
        XCTAssertEqual(stop.energy, x.energy / 2, accuracy: 1e-6); XCTAssertEqual(stop.to, 50, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(stop.record(slots)).cost, x.cost / 2, accuracy: 1e-6)
        // Räcker inte priserna uppskattas slutet, och räknas om när de kommer.
        var short = try XCTUnwrap(ChargeSession(charge: c, settings: s, area: .SE3, start: day.addingTimeInterval(23 * 3600), slots: Array(slots.prefix(96)), flat: nil))
        XCTAssertFalse(short.complete); XCTAssertEqual(short.marks.last!.time.timeIntervalSince(short.end), 0, accuracy: 0.01)
        short.update(slots); XCTAssertTrue(short.complete)
        // Fast pris: ingen besparing.
        let flat = try XCTUnwrap(ChargeSession(charge: c, settings: s, area: .SE3, start: start, slots: [], flat: 1.5))
        XCTAssertEqual(flat.cost, c.energy * 1.5, accuracy: 1e-9); XCTAssertNil(try XCTUnwrap(flat.record([])).saved)
        let log = ChargeLog(session: x, records: [r], pending: [stop])
        XCTAssertEqual(try JSONDecoder().decode(ChargeLog.self, from: JSONEncoder().encode(log)), log)
    }

    func testStatistik() throws {
        let day = Day.start(ISO8601DateFormatter().date(from: "2026-12-27T12:00:00Z")!), now = Day.adding(3, to: day)
        let slots = (0..<192).map { i -> Slot in
            let t = day.addingTimeInterval(Double(i) * 900), h = Day.hour(t)
            return Slot(start: t, end: t.addingTimeInterval(900), spot: h < 6 || h >= 22 ? 1 : 2)
        }
        let terms = ChargeTerms(area: .SE3, fees: 80, extra: nil, flat: nil, perMil: 2)
        let night = Day.adding(1, to: day)
        // 40 kWh på fyra timmar kl. 01–05: 1,25 kr + 0,80 kr. Från kl. 17 hade det kostat 2,50 kr + 0,80 kr.
        var e = ChargeInput(car: "Bil", start: night.addingTimeInterval(3600), end: night.addingTimeInterval(5 * 3600), energy: 40, terms: terms, checked: true)
        XCTAssertNil(e.problem(now: now)); XCTAssertEqual(e.days.count, 2)
        let r = try XCTUnwrap(e.record(slots))
        XCTAssertEqual(r.cost, 40 * 2.05, accuracy: 1e-6); XCTAssertEqual(try XCTUnwrap(r.saved), 40 * 1.25, accuracy: 1e-6); XCTAssertEqual(r.mil, 20)
        // Laddboxens siffra ändrar kostnaden lika mycket.
        e.energy = 44; XCTAssertEqual(try XCTUnwrap(e.record(slots)).cost, 44 * 2.05, accuracy: 1e-6)
        XCTAssertNil(e.record(Array(slots.suffix(96)))) // kvällen före saknas
        // Laddningar som inte kan stämma.
        e.energy = 0; XCTAssertNotNil(e.problem(now: now)); XCTAssertNil(e.record(slots))
        e.energy = 400; XCTAssertNotNil(e.problem(now: now))
        e.energy = 40; XCTAssertNotNil(e.problem(now: e.start))
        let end = e.end; e.end = e.start; XCTAssertNotNil(e.problem(now: now)); XCTAssertNil(e.record(slots)); e.end = end
        // Fast pris: ingen besparing och inga priser att hämta.
        e.terms.flat = 1.5; XCTAssertEqual(e.days, [])
        let flat = try XCTUnwrap(e.record([])); XCTAssertEqual(flat.cost, 60, accuracy: 1e-6); XCTAssertNil(flat.saved)

        let sum = ChargeStats([r, flat])
        XCTAssertEqual(sum.count, 2); XCTAssertEqual(sum.cost, 142, accuracy: 1e-6); XCTAssertEqual(try XCTUnwrap(sum.saved), 50, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(sum.mil), 40, accuracy: 1e-6); XCTAssertEqual(sum.checked, 2)
        var s = Settings(); s.petrol = 20; s.petrolUse = 0.5
        XCTAssertEqual(try XCTUnwrap(sum.petrol(s)), 400, accuracy: 1e-6)
        XCTAssertNil(ChargeStats([flat]).saved); XCTAssertNil(ChargeStats([]).mil)

        // Månaderna: december räknas i svensk tid, och tomma månader finns med.
        let months = ChargeStats.months([r, flat], now: now)
        XCTAssertEqual(months.count, 12); XCTAssertEqual(months.last?.stats.count, 2); XCTAssertEqual(months.first?.stats.count, 0)
        XCTAssertEqual(Day.iso(months[0].id), "2026-01-01"); XCTAssertEqual(Day.iso(ChargeStats.month(ISO8601DateFormatter().date(from: "2026-12-31T23:30:00Z")!)), "2027-01-01")

        XCTAssertEqual(ChargeStats.about(148), "ca 150\u{a0}kr"); XCTAssertEqual(ChargeStats.about(-23), "ca 25\u{a0}kr"); XCTAssertEqual(ChargeStats.about(3.4), "ca 3\u{a0}kr"); XCTAssertNil(ChargeStats.about(0.3))

        // En laddning som sparades av en äldre version går att läsa, och bilens namn ger sträckan.
        let old = #"{"records":[{"id":"6B29FC40-CA47-1067-B31D-00DD010662DA","car":"Volvo EX30 Extended Range","start":0,"end":3600,"energy":10,"cost":20,"saved":5}],"pending":[]}"#
        let log = try JSONDecoder().decode(ChargeLog.self, from: Data(old.utf8))
        XCTAssertNil(log.records[0].checked); XCTAssertNotNil(log.records[0].mil)

        // Avgifterna och månadspriset som gällde när bilen laddade.
        s.area = .SE3; s.contract = .fixed; s.fixedPrice = 90; s.ownFees = 60
        let car = try XCTUnwrap(Car.find("volvo-ex30-extended-range")), t = try XCTUnwrap(ChargeTerms(s, car: car, at: day, month: nil, prices: nil))
        XCTAssertEqual(try XCTUnwrap(t.flat), 1.5, accuracy: 1e-9); XCTAssertEqual(t.fees, 60)
        s.contract = .month; XCTAssertNil(ChargeTerms(s, car: car, at: day, month: nil, prices: nil))
        s.contract = .hour; XCTAssertNil(try XCTUnwrap(ChargeTerms(s, car: car, at: day, month: nil, prices: nil)).flat)
    }

    func testDagensLage() {
        let day = Day.start(ISO8601DateFormatter().date(from: "2026-12-27T12:00:00Z")!)
        func text(_ spot: (Int) -> Double, at hour: Int, hourly: Bool = true) -> String {
            let slots = (0..<24).map { i in Slot(start: day.addingTimeInterval(Double(i) * 3600), end: day.addingTimeInterval(Double(i + 1) * 3600), spot: spot(i)) }
            return Outlook.text(Prices(area: .SE3, slots: slots, day: day, hasTomorrow: false, fetched: day), now: day.addingTimeInterval(Double(hour) * 3600 + 60), hourly: hourly)!
        }
        XCTAssertEqual(text({ $0 == 22 ? 0.5 : 1 }, at: 10), "Vänta till i kväll kl.\u{a0}22:00, då är elpriset ungefär hälften så högt.")
        XCTAssertEqual(text({ $0 == 14 ? 0.7 : 1 }, at: 10), "Vänta till kl.\u{a0}14:00, då är elpriset ca 30 % lägre.")
        XCTAssertEqual(text({ $0 == 14 ? 0 : 1 }, at: 10, hourly: false), "Lägst blir elpriset kl.\u{a0}14:00, nära noll.")
        XCTAssertEqual(text({ _ in 1 }, at: 10), "Elpriset ändras inte mycket de närmaste timmarna.")
        XCTAssertEqual(text({ $0 < 12 ? 0.4 : 1 }, at: 10), "Elen är billig nu. Senare blir den dyrare.")
        XCTAssertEqual(text({ $0 < 12 ? 0.01 : 1 }, at: 10), "Elpriset är nära noll just nu.")
    }

    /// Val som sparades av version 1.0 (16), ska fortfarande gå att läsa.
    func testAldreInstallningar() throws {
        let old = #"{"area":"SE4","car":"volvo-ex30-extended-range","box":7.4,"fees":65,"winter":"cold","from":30,"to":90}"#
        let s = try JSONDecoder().decode(Settings.self, from: Data(old.utf8))
        XCTAssertEqual(s.area, .SE4)
        XCTAssertEqual(s.box, 7.4)
        XCTAssertEqual(s.winter, .cold)
        XCTAssertEqual(s.mil, 125)
        XCTAssertTrue(s.losses)
        XCTAssertTrue(s.monthly)
        XCTAssertEqual(s.contract, .hour)
        XCTAssertEqual(s.ownPower, false)
        XCTAssertEqual(s.ownFees, 65)
        // Reglaget för effektavgiften är borta: var den avslagen är inget nätbolag valt. 80 öre var förvalet, inte ett eget belopp.
        func read(_ json: String) throws -> Settings { try JSONDecoder().decode(Settings.self, from: Data(json.utf8)) }
        XCTAssertNil(try read(#"{"network":"goteborg","powerFee":false,"fees":80}"#).network)
        let on = try read(#"{"area":"SE3","network":"goteborg","powerFee":true,"fees":80}"#)
        XCTAssertEqual(on.network, "goteborg"); XCTAssertNil(on.ownFees)
    }

    /// Elområdet där man är ska bli samma som på sajten.
    func testElomrade() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "facit", withExtension: "json"))
        let facit = try JSONDecoder().decode(Facit.self, from: Data(contentsOf: url)), map = try XCTUnwrap(AreaMap.shared)
        XCTAssertGreaterThan(facit.platser.count, 200)
        for p in facit.platser {
            let n = map.nearest(latitude: p.lat, longitude: p.lon)
            XCTAssertEqual(n[0].km, p.km, accuracy: 1e-6, "\(p.lat) \(p.lon)")
            XCTAssertEqual(n[1].km, p.nara, accuracy: 1e-6, "\(p.lat) \(p.lon)")
            if p.km != p.nara { XCTAssertEqual(n[0].area, p.omr, "\(p.lat) \(p.lon)") }
        }
    }

    /// Ett laddpass över midnatt kan ge två av månadens tre dygnstoppar.
    func testEffektavgiftOverMidnatt() throws {
        func date(_ s: String) -> Date { ISO8601DateFormatter().date(from: "2026-12-\(s):00+01:00")! }
        var s = Settings(); s.area = .SE3; s.network = "goteborg"
        var fee = try XCTUnwrap(PowerFee(s, now: date("28T17:00")))
        fee.passes = 1
        XCTAssertEqual(fee.increase(from: date("28T23:30"), to: date("29T06:10"), power: 11), 138.83, accuracy: 0.01)
        XCTAssertEqual(fee.increase(from: date("28T22:15"), to: date("29T06:24"), power: 9), 163.33, accuracy: 0.01)
        XCTAssertEqual(fee.increase(from: date("28T23:45"), to: date("29T06:25"), power: 11), 114.33, accuracy: 0.01)
        fee.passes = 3
        XCTAssertEqual(fee.increase(from: date("28T23:30"), to: date("29T06:10"), power: 11), 343, accuracy: 0.01)
        // Årsskiftet: 1,5 kW den 31 december för 49 kr och 7 kW den 1 januari för 53 kr.
        fee = try XCTUnwrap(PowerFee(s, now: date("31T17:00")))
        fee.passes = 1
        XCTAssertEqual(fee.increase(from: date("31T23:30"), to: date("31T23:30").addingTimeInterval(24000), power: 11), (1.5 * 49 + 7 * 53) / 3, accuracy: 0.01)
        // Nacka: tre timmar från samma natt får räknas.
        s.network = "nacka"
        fee = try XCTUnwrap(PowerFee(s, now: date("28T17:00")))
        fee.passes = 1
        XCTAssertEqual(fee.increase(from: date("28T23:45"), to: date("29T06:21"), power: 11), 7 * 56.52, accuracy: 0.01)
    }

    /// Laddeffekten kan inte vara högre än huvudsäkringen klarar.
    /// Klar senast, den hämtade temperaturen, laddaren som är vald och äldre sparade val.
    func testKvallsnotis() throws {
        let start = try XCTUnwrap(Day.calendar.date(from: DateComponents(year: 2026, month: 12, day: 27)))
        // Billigt kl. 01–05 i morgon natt, annars 80 öre.
        func prices(_ days: Int, low: ClosedRange<Int> = 25...28) -> Prices {
            let slots = (0..<days * 24).map { (i: Int) -> Slot in
                let t = start.addingTimeInterval(Double(i) * 3600)
                return Slot(start: t, end: t.addingTimeInterval(3600), spot: low.contains(i) ? 0.08 : 0.8)
            }
            return Prices(area: .SE3, slots: slots, day: start, hasTomorrow: days > 1, fetched: start)
        }
        let now = start.addingTimeInterval(14 * 3600)
        var s = Settings()
        s.area = .SE3; s.car = Car.customID
        XCTAssertFalse(s.evening)
        XCTAssertTrue(EveningNote.plan(s, prices: prices(2), busy: nil, now: now).isEmpty)
        s.evening = true
        XCTAssertEqual(try JSONDecoder().decode(Settings.self, from: JSONEncoder().encode(s)), s)
        let plan = EveningNote.plan(s, prices: prices(2), busy: nil, now: now)
        XCTAssertEqual(plan.count, 7)
        XCTAssertTrue(plan.allSatisfy { Day.clock($0.time) == "19:00" })
        XCTAssertTrue(plan[0].note.title.hasPrefix("Ladda i natt kl. 01:00–"), plan[0].note.title)
        XCTAssertTrue(plan[0].note.body.hasPrefix("Din bil från 20 till 80"), plan[0].note.body)
        // Bara kvällen vars priser är kända får en tid. De andra ber en öppna appen.
        XCTAssertTrue(plan.dropFirst().allSatisfy { $0.note == .fallback })
        XCTAssertEqual(EveningNote.plan(s, prices: prices(1), busy: nil, now: now).first?.note, .fallback)
        XCTAssertEqual(EveningNote.plan(s, prices: nil, busy: nil, now: now).first?.note, .fallback)
        // Billigast redan när notisen kommer.
        XCTAssertEqual(EveningNote.plan(s, prices: prices(2, low: 18...30), busy: nil, now: now).first?.note.title, "Ladda bilen nu")
        // Efter kl. 19 börjar det i morgon, och en laddning som pågår då behöver ingen notis.
        XCTAssertEqual(EveningNote.plan(s, prices: prices(2), busy: nil, now: start.addingTimeInterval(20 * 3600)).count, 6)
        XCTAssertEqual(EveningNote.plan(s, prices: prices(2), busy: start.addingTimeInterval(22 * 3600), now: now).count, 6)
        s.contract = .fixed
        XCTAssertTrue(EveningNote.plan(s, prices: prices(2), busy: nil, now: now).isEmpty)
        // Hämtningen i bakgrunden: kl. 13.15, igen efter 20 minuter om priserna saknas, annars nästa dag.
        func next(_ hour: Double, _ has: Bool) -> Double { EveningNote.nextFetch(hasTomorrow: has, now: start.addingTimeInterval(hour * 3600)).timeIntervalSince(start) / 3600 }
        XCTAssertEqual(next(9, false), 13.25, accuracy: 1e-6)
        XCTAssertEqual(next(14, false), 14 + 1.0 / 3, accuracy: 1e-6)
        XCTAssertEqual(next(14, true), 37.25, accuracy: 1e-6)
        XCTAssertEqual(next(18.9, false), 37.25, accuracy: 1e-6)
    }

    func testNyaVal() throws {
        var s = try JSONDecoder().decode(Settings.self, from: Data(#"{"area":"SE3","winter":"t-6","box":11}"#.utf8))
        XCTAssertEqual(s.foundTemp, -6)
        XCTAssertNil(s.ready)
        s.found(3, use: false)
        XCTAssertEqual(s.winter.temperature, 3)
        s.winter = .off
        s.found(5, use: false)
        XCTAssertEqual(s.winter, .off)
        XCTAssertEqual(s.foundTemp, 5)
        s.ready = 420; s.heating = .berg; s.houseKw = 8; s.fuse = 16
        XCTAssertEqual(try JSONDecoder().decode(Settings.self, from: JSONEncoder().encode(s)), s)
        XCTAssertEqual(Ready.text(425), "07:05")
        // Bilen med två laddare: bytet går fram och tillbaka och följer inte med till nästa bil.
        let car = try XCTUnwrap(Car.all.first { $0.ac == 11 && $0.acAlt == 22 })
        s.fuse = 35; s.box = 22
        s.choose(car.id)
        s.useAltCharger(true, car: car); s.holdPower()
        XCTAssertEqual(s.version(car).ac, 22)
        XCTAssertEqual(Charge(car: car, settings: s, now: .now).unfused, 22)
        s.useAltCharger(false, car: car); s.holdPower()
        XCTAssertEqual(s.version(car), car)
        XCTAssertEqual(s.box, 22)
        s.useAltCharger(true, car: car)
        s.choose(try XCTUnwrap(Car.all.first { $0.acAlt == nil }).id); s.holdPower()
        XCTAssertNil(s.altCharger)
    }

    /// Kortet om effektavgift: den billigaste effekten är med bland sidorna och är aldrig dyrare än den valda.
    func testLaddeffekter() throws {
        let start = Day.start(ISO8601DateFormatter().date(from: "2027-01-12T12:00:00+01:00")!)
        let slots = (0..<192).map { i in Slot(start: start.addingTimeInterval(Double(i) * 900), end: start.addingTimeInterval(Double(i + 1) * 900), spot: 0.4 + 0.3 * sin(Double(i) / 15)) }
        let prices = Prices(area: .SE3, slots: slots, day: start, hasTomorrow: true, fetched: start), now = start.addingTimeInterval(17 * 3600)
        var s = Settings()
        s.area = .SE3; s.fuse = 20; s.heating = .berg
        for network in ["goteborg", "goteborgtid", "nacka", Network.other] {
            s.network = network; s.ownFee = 60
            for car in Car.all.enumerated().filter({ $0.offset % 40 == 0 }).map(\.element) {
                s.choose(car.id); s.holdPower()
                let c = try XCTUnwrap(PowerChoice(s, car: car, plan: Plan(car: car, settings: s, prices: prices, now: now), prices: prices, price: nil, now: now), car.id)
                let save = c.saving(c.best)
                XCTAssertTrue(c.best == c.chosen || save.fee + save.power > 8, car.id)
                XCTAssertGreaterThanOrEqual(c.highest, c.best.power - 0.05, car.id)
                XCTAssertTrue(c.pages.isEmpty || c.pages.indices.contains(c.first), car.id)
                XCTAssertEqual(c.pages.map(\.power), c.pages.map(\.power).sorted(by: >), car.id)
            }
        }
    }

    /// Avtalen, milkostnaden och historiken, räknade för hand.
    func testJamforelser() throws {
        let now = try XCTUnwrap(Day.calendar.date(from: DateComponents(year: 2026, month: 12, day: 27, hour: 9)))
        var s = Settings()
        s.area = .SE3; s.car = "volvo-ex30-extended-range"; s.fixedPrice = 100
        let car = try XCTUnwrap(s.chosenCar), c = Charge(car: car, settings: s, now: now), t0 = Day.start(now)
        XCTAssertEqual(c.fees, 80)
        XCTAssertEqual(c.gridPerMil, 2, accuracy: 1e-9)
        // Halva dygnet kostar 40 öre och halva 120 öre, utan moms.
        let day = (0..<24).map { $0 < 12 ? 0.4 : 1.2 }
        let prices = Prices(area: .SE3, slots: day.enumerated().map { Slot(start: t0.addingTimeInterval(Double($0) * 3600), end: t0.addingTimeInterval(Double($0 + 1) * 3600), spot: $1) }, day: t0, hasTomorrow: false, fetched: now)
        let x = try XCTUnwrap(ContractComparison(s, charge: c, month30: Array(repeating: day, count: 30), prices: prices, now: now))
        XCTAssertEqual(x.kwh, 250, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(x[.hour].month), 250 * 1.3, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(x[.month].month), 250 * 1.8, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(x[.fixed].month), 250 * 1.8, accuracy: 1e-6)
        XCTAssertTrue(x[.hour].cheapest && x[.hour].mine)
        XCTAssertEqual(try XCTUnwrap(x.saving).kr, 125, accuracy: 1e-6)
        XCTAssertEqual(ContractComparison(s, charge: c, month30: [day], prices: prices, now: now)?.days, 0, "Ett enda dygn räcker inte för 30 dygns snitt")
        // Ett år med 100 öre utan moms: 2 kWh/mil x (1,25 + 0,80) kr.
        let file = MonthFile(start: "2025-12-01", SE1: nil, SE2: nil, SE3: Array(repeating: 100, count: 400), SE4: nil)
        let m = MileCost(s, charge: c, best: nil, nowRun: nil, month30: [], month: file, prices: prices, now: now)
        XCTAssertEqual(m.rows.map(\.id), [.petrol, .diesel])
        XCTAssertEqual(m.rows[0].perMil, 11.96, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(m.year).lowerBound, ((11.96 - 4.1) * 150).rounded() * 10, accuracy: 0.1)
        let days = file.daily(.SE3, now: now), months = MonthFile.grouped(days, by: .month)
        XCTAssertEqual(days.count, 392)
        XCTAssertEqual(months.count, 13)
        XCTAssertEqual(months.last?.days, 27)
        XCTAssertEqual(MonthFile.grouped(days, by: .year).map(\.ore), [125, 125])
    }

    func testHuvudsakring() {
        var s = Settings()
        s.box = 22; s.network = Network.other; s.fuse = 35
        s.holdPower()
        XCTAssertEqual(s.box, 22)
        s.fuse = 16; s.ownPower = true; s.ownKw = 22
        s.holdPower()
        XCTAssertEqual(s.box, 11)
        XCTAssertEqual(s.ownKw, 11, accuracy: 1e-9)
        XCTAssertEqual(s.allowedBoxes, [2.3, 3.7, 11])
        s.box = 7.4
        s.holdPower()
        XCTAssertEqual(s.box, 3.7)
        // Säkringen gäller även utan effektavgift.
        s.network = nil
        XCTAssertEqual(s.allowedBoxes, [2.3, 3.7, 11])
        s.fuse = nil
        XCTAssertEqual(s.allowedBoxes, Settings.boxes)
        XCTAssertEqual(s.maxOwnKw, 400)
    }

    func testBilar() {
        XCTAssertGreaterThan(Car.all.count, 480)
        XCTAssertEqual(Set(Car.all.map(\.id)).count, Car.all.count)
        func first(_ q: String) -> [String] { Car.search(q, in: Car.all).map(\.name) }
        XCTAssertTrue(first("vw id4").contains { $0.hasPrefix("Volkswagen ID.4") })
        XCTAssertTrue(first("skoda enyaq 85").contains { $0.contains("Enyaq 85") })
        XCTAssertTrue(first("ev 6").allSatisfy { $0.contains("EV6") })
        XCTAssertTrue(first("model y").allSatisfy { $0.contains("Model Y") })
        XCTAssertTrue(first("xyzxyz").isEmpty)
        XCTAssertTrue(first("ix 45").contains("BMW iX xDrive45"))
        let size = Car.search("77 kWh", in: Car.all)
        XCTAssertTrue(!size.isEmpty && size.allSatisfy { $0.kwh.rounded() == 77 || $0.name.contains("77 kWh") })
        XCTAssertTrue(first("ioniq 5 77 kwh").allSatisfy { $0.contains("Ioniq 5") })
    }
}
