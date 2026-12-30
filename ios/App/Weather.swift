import CoreLocation
import SwiftUI

/// Frågar telefonen var man är och lämnar platsen vidare.
@Observable @MainActor
final class Locator: NSObject {
    /// Det som ska göras med platsen: ändra något, eller visa ett fel.
    enum Outcome { case apply(@MainActor () -> Void, note: String?), failed(String) }
    static let blocked = "Uppdateras inte, för appen får inte använda din plats. Välj Vid användning av appen i telefonens inställningar."

    private(set) var loading = false
    var message: String?
    @ObservationIgnored private let location = CLLocationManager()
    @ObservationIgnored private var quiet = false
    /// Räknas upp för varje fråga, så att ett gammalt svar aldrig används.
    @ObservationIgnored private var number = 0
    @ObservationIgnored private var work: (@MainActor (CLLocationCoordinate2D) async -> Outcome)?

    override init() {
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
        case .denied, .restricted: fail("Appen får inte använda din plats. Tillåt det i telefonens inställningar under Elladda, eller välj elområde själv.")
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
        fail("Din plats kunde inte hittas just nu. Försök igen, eller välj elområde själv.")
    }
}

/// Elområdenas gränser, samma fil och räkning som sajtens areaAt.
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
    /// Hittar elområdet där man är och temperaturen från SMHI. Platsen avrundas till ungefär en kilometer, skickas bara dit och sparas inte.
    /// Svarar inte SMHI används elområdet ändå, och temperaturen är nil.
    func find(quiet: Bool = false, _ done: @escaping @MainActor (Area, Int?) -> Void) {
        fetch(quiet: quiet) { c in
            switch AreaMap.place(c) {
            case .inside(let area, let note):
                let t = try? await SMHI.temperature(latitude: c.latitude, longitude: c.longitude)
                let missing = t == nil && !quiet ? "Temperaturen kunde inte hämtas just nu. Försök igen om en stund." : nil
                return .apply({ done(area, t) }, note: [note, missing].compactMap { $0 }.joined(separator: " ").nonEmpty)
            case .outside: return .failed("Du verkar vara utanför Sverige. Välj elområde själv.")
            case .missing: return .failed("Elområdet kunde inte hittas. Välj elområde själv.")
            }
        }
    }
}
private extension String { var nonEmpty: String? { isEmpty ? nil : self } }

/// Knappen under elområdena i Inställningar: elområdet och temperaturen där man är. Elområdet följer med när man reser, tills man väljer ett själv.
struct PlaceRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let s = model.settings, on = s.autoArea, allowed = model.place.allowed
        VStack(alignment: .leading, spacing: 6) {
            Button { model.locate() } label: {
                HStack {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(!on ? "Hitta elområde och temperatur" : [s.area?.rawValue, s.foundTemp.map { Winter(temperature: $0).name }].compactMap { $0 }.joined(separator: " och ") + " där du är")
                            Text(!on ? "Efter var du är." : !allowed ? Locator.blocked : (s.tempTime.map { "Hämtat \(when($0)). " } ?? "") + "Uppdateras när du öppnar appen.").font(.caption).foregroundStyle(Color.muted)
                        }
                    } icon: { Image(systemName: "location") }
                    Spacer()
                    if model.place.loading { ProgressView() } else if on { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.brand) }
                }
                .contentShape(.rect)
            }
            .disabled(model.place.loading)
            if let text = model.place.message { Text(text).font(.caption).foregroundStyle(Color.muted) }
        }
    }
    private func when(_ t: Date) -> String {
        (Day.same(t, .now) ? "" : t.formatted(.dateTime.day().month(.wide).locale(Locale(identifier: "sv_SE"))) + " ") + "kl.\u{a0}" + Day.clock(t)
    }
}

/// Med temperaturen där man är räcker ett reglage. Utan den väljer man själv hur kallt det är.
struct ColdRows: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        @Bindable var model = model
        if let t = model.settings.foundTemp, model.place.allowed {
            Toggle(isOn: Binding { model.settings.winter != .off } set: { model.settings.winter = $0 ? Winter(temperature: t) : .off }) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Räkna med temperatur")
                    Text("\(Winter(temperature: t).name) där du är, från SMHI").font(.caption).foregroundStyle(Color.muted)
                }
            }
            .tint(.green)
        } else {
            Segments(label: "Vinter", items: Winter.allCases.map { ($0, $0.name) }, value: $model.settings.winter).listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
        }
    }
}
