import CoreLocation
import SwiftUI

/// Frågar telefonen var man är och lämnar platsen vidare. Temperaturen och elområdet har var sin.
@Observable @MainActor
final class Locator: NSObject {
    /// Det som ska göras med platsen: ändra något, eller visa ett fel.
    enum Outcome { case apply(@MainActor () -> Void, note: String?), failed(String) }
    static let blocked = "Uppdateras inte, för appen får inte använda din plats. Välj Vid användning av appen i telefonens inställningar."

    private(set) var loading = false
    var message: String?
    @ObservationIgnored private let location = CLLocationManager()
    @ObservationIgnored private let instead: String
    @ObservationIgnored private var quiet = false
    /// Räknas upp för varje fråga, så att ett gammalt svar aldrig används.
    @ObservationIgnored private var number = 0
    @ObservationIgnored private var work: (@MainActor (CLLocationCoordinate2D) async -> Outcome)?

    /// instead: vad man kan göra i stället när platsen inte går att använda.
    init(instead: String) {
        self.instead = instead
        super.init()
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    var allowed: Bool {
        #if DEBUG
        if UserDefaults.standard.string(forKey: "ort") != nil { return true }
        #endif
        return [.authorizedWhenInUse, .authorizedAlways].contains(location.authorizationStatus)
    }

    /// quiet: uppdatering utan tryck. Den frågar aldrig om lov och visar inget om den misslyckas.
    func fetch(quiet: Bool = false, _ work: @escaping @MainActor (CLLocationCoordinate2D) async -> Outcome) {
        guard !loading, !quiet || allowed else { return }
        self.quiet = quiet
        number += 1
        message = nil
        loading = true
        self.work = work
        #if DEBUG
        if let p = UserDefaults.standard.string(forKey: "ort")?.split(separator: "/").compactMap({ Double($0) }), p.count == 2 {
            found(CLLocationCoordinate2D(latitude: p[0], longitude: p[1]))
            return
        }
        #endif
        ask()
    }

    /// Ett svar som är på väg gäller inte längre, till exempel när man har valt själv.
    func cancel() { number += 1; work = nil; loading = false; message = nil }

    private func ask() {
        switch location.authorizationStatus {
        case .notDetermined: location.requestWhenInUseAuthorization()
        case .denied, .restricted: fail("Appen får inte använda din plats. Tillåt det i telefonens inställningar under Elladda, eller \(instead).")
        default: location.requestLocation()
        }
    }
    private func fail(_ text: String) {
        work = nil
        loading = false
        if !quiet { message = text }
    }
    private func found(_ c: CLLocationCoordinate2D) {
        guard let work else { return }
        self.work = nil
        let mine = number
        Task {
            let outcome = await work(c)
            guard mine == number else { return }
            switch outcome {
            case .apply(let change, let note):
                loading = false
                message = note
                change()
            case .failed(let text): fail(text)
            }
        }
    }
}

extension Locator: @preconcurrency CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if work != nil && manager.authorizationStatus != .notDetermined { ask() }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if let p = locations.last { found(p.coordinate) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard work != nil else { return }
        fail("Din plats kunde inte hittas just nu. Försök igen, eller \(instead).")
    }
}

/// Elområdenas gränser, samma fil och räkning som sajtens areaAt. Platsen lämnar aldrig telefonen.
struct AreaMap: Decodable {
    let SE1, SE2, SE3, SE4: [[Double]]
    static let shared: AreaMap? = Bundle.main.url(forResource: "elomraden", withExtension: "json")
        .flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(AreaMap.self, from: $0) }

    /// Elområdena med det närmaste först. km är 0 i det område där man är.
    func nearest(latitude lat: Double, longitude lon: Double) -> [(area: Area, km: Double)] {
        let kx: Double = cos(lat * .pi / 180) * 111.2, ky = 111.2
        func distance(_ rings: [[Double]]) -> Double {
            var inside = false, km = Double.infinity
            for r in rings {
                for i in stride(from: 0, to: r.count - 1, by: 2) {
                    let k = (i + 2) % r.count
                    let ax: Double = (r[i] / 1000 - lon) * kx, ay: Double = (r[i + 1] / 1000 - lat) * ky
                    let bx: Double = (r[k] / 1000 - lon) * kx, by: Double = (r[k + 1] / 1000 - lat) * ky
                    let dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy
                    if (ay > 0) != (by > 0), 0 < dx * -ay / dy + ax { inside.toggle() }
                    let u: Double = l > 0 ? max(0, min(1, -(ax * dx + ay * dy) / l)) : 0
                    km = min(km, hypot(ax + u * dx, ay + u * dy))
                }
            }
            return inside ? 0 : km
        }
        let all: [(area: Area, km: Double)] = [(.SE1, distance(SE1)), (.SE2, distance(SE2)), (.SE3, distance(SE3)), (.SE4, distance(SE4))]
        return all.sorted { $0.km < $1.km }
    }

    /// Elområdet på en plats, eller ett fel utanför Sverige. note när gränsen är nära, för gränserna är förenklade.
    enum Place { case inside(Area, note: String?), outside, missing }
    static func place(_ c: CLLocationCoordinate2D) -> Place {
        guard let n = shared?.nearest(latitude: c.latitude, longitude: c.longitude) else { return .missing }
        if n[0].km > 10 { return .outside }
        return .inside(n[0].area, note: n[1].km < 30 ? "Det är nära gränsen till \(n[1].area.rawValue), så kontrollera på elräkningen." : nil)
    }
}

extension Locator {
    /// Hittar elområdet där man är och lämnar det till done.
    func findArea(quiet: Bool = false, _ done: @escaping (Area) -> Void) {
        fetch(quiet: quiet) { c in
            switch AreaMap.place(c) {
            case .inside(let area, let note): return .apply({ done(area) }, note: note)
            case .outside: return .failed("Du verkar vara utanför Sverige. Välj elområde själv.")
            case .missing: return .failed("Elområdet kunde inte hittas. Välj elområde själv.")
            }
        }
    }
    /// Temperaturen från SMHI. Platsen avrundas till ungefär en kilometer, skickas bara dit och sparas inte.
    func temperature(quiet: Bool = false, _ done: @escaping (Int) -> Void) {
        fetch(quiet: quiet) { c in
            do {
                let t = try await SMHI.temperature(latitude: c.latitude, longitude: c.longitude)
                return .apply({ done(t) }, note: nil)
            } catch SMHI.Failure.outside {
                return .failed("SMHI har ingen prognos där du är. Välj vinterläge själv.")
            } catch {
                return .failed("Temperaturen kunde inte hämtas just nu. Försök igen, eller välj vinterläge själv.")
            }
        }
    }
}

/// Knappen under elområdena i Inställningar. Vald följer elområdet med när man reser, tills man väljer ett själv.
struct AreaRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let on = model.settings.autoArea
        VStack(alignment: .leading, spacing: 6) {
            Button { model.findArea() } label: {
                HStack {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(on ? (model.settings.area.map { "\($0.rawValue) där du är" } ?? "Elområdet där du är") : "Hitta mitt elområde")
                            Text(!on ? "Väljer elområde efter var du är." : model.place.allowed ? "Uppdateras när du öppnar appen." : Locator.blocked).font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "location") }
                    Spacer()
                    if model.place.loading { ProgressView() } else if on { Image(systemName: "checkmark").fontWeight(.semibold) }
                }
                .contentShape(.rect)
            }
            .disabled(model.place.loading)
            if let text = model.place.message { Text(text).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

/// Knappen under vinterläget i Inställningar.
struct TemperatureRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let s = model.settings, on = s.winter.temperature != nil
        VStack(alignment: .leading, spacing: 6) {
            Button { model.fetchTemperature() } label: {
                HStack {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(on ? "\(s.winter.name) där du är" : "Använd temperaturen där jag är")
                            if on, let t = s.tempTime {
                                Text("Hämtad \(when(t)) från SMHI. " + (model.weather.allowed ? "Uppdateras när du öppnar appen." : Locator.blocked)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } icon: { Image(systemName: "thermometer.medium") }
                    Spacer()
                    if model.weather.loading { ProgressView() } else if on { Image(systemName: "checkmark").fontWeight(.semibold) }
                }
                .contentShape(.rect)
            }
            .disabled(model.weather.loading)
            if let text = model.weather.message { Text(text).font(.caption).foregroundStyle(.secondary) }
        }
    }
    private func when(_ t: Date) -> String {
        (Day.same(t, .now) ? "" : t.formatted(.dateTime.day().month(.wide).locale(Locale(identifier: "sv_SE"))) + " ") + "kl.\u{a0}" + Day.clock(t)
    }
}
