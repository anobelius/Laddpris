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
        let serier: [Serie]; let cases: [Fall]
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
            XCTAssertEqual(Fmt.duration(c.hours), f.tid, id)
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

    func testLaddstationer() {
        let all = StationStore.local()
        XCTAssertGreaterThan(all.count, 3000)
        XCTAssertTrue(all.allSatisfy { (54...70).contains($0.lat) && (10...25).contains($0.lon) && !$0.name.isEmpty })
        XCTAssertTrue(all.contains { $0.fast && $0.maxKw >= 50 })
        XCTAssertEqual(Station.text(meters: 444), "440 m")
        XCTAssertEqual(Station.text(meters: 2540), "2,5 km")
    }

    /// Val som sparades av version 1.0 (16), innan utseendet fanns, ska fortfarande gå att läsa.
    func testAldreInstallningar() throws {
        let old = #"{"area":"SE4","car":"volvo-ex30-extended-range","box":7.4,"fees":65,"winter":"cold","from":30,"to":90}"#
        let s = try JSONDecoder().decode(Settings.self, from: Data(old.utf8))
        XCTAssertEqual(s.area, .SE4)
        XCTAssertEqual(s.box, 7.4)
        XCTAssertNil(s.theme)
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
    }
}
