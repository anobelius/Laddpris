import CoreLocation
import SwiftUI

/// Temperaturen där man är, från SMHI. Platsen avrundas till ungefär en kilometer, skickas bara till SMHI och sparas inte.
@Observable @MainActor
final class Weather: NSObject {
    private(set) var loading = false
    var message: String?
    @ObservationIgnored private let location = CLLocationManager()
    @ObservationIgnored private var quiet = false
    @ObservationIgnored private var done: ((Int) -> Void)?

    override init() {
        super.init()
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    /// quiet: uppdatering utan tryck. Den frågar aldrig om lov och visar inget om den misslyckas.
    func fetch(quiet: Bool = false, _ done: @escaping (Int) -> Void) {
        guard !loading else { return }
        self.quiet = quiet
        #if DEBUG
        if let p = UserDefaults.standard.string(forKey: "ort")?.split(separator: "/").compactMap({ Double($0) }), p.count == 2 {
            loading = true
            self.done = done
            Task { await load(CLLocationCoordinate2D(latitude: p[0], longitude: p[1])) }
            return
        }
        #endif
        if quiet && ![.authorizedWhenInUse, .authorizedAlways].contains(location.authorizationStatus) { return }
        message = nil
        loading = true
        self.done = done
        ask()
    }

    /// Ett svar som är på väg gäller inte längre, till exempel när man har valt vinterläge själv.
    func cancel() { done = nil; loading = false; message = nil }

    private func ask() {
        switch location.authorizationStatus {
        case .notDetermined: location.requestWhenInUseAuthorization()
        case .denied, .restricted: fail("Appen får inte använda din plats. Tillåt det i telefonens inställningar under Elladda, eller välj vinterläge själv.")
        default: location.requestLocation()
        }
    }
    private func fail(_ text: String) {
        guard done != nil else { return }
        done = nil
        loading = false
        if !quiet { message = text }
    }

    private func load(_ c: CLLocationCoordinate2D) async {
        do {
            let t = try await SMHI.temperature(latitude: c.latitude, longitude: c.longitude)
            let done = self.done
            self.done = nil
            loading = false
            done?(t)
        } catch SMHI.Failure.outside {
            fail("SMHI har ingen prognos där du är. Välj vinterläge själv.")
        } catch {
            fail("Temperaturen kunde inte hämtas just nu. Försök igen, eller välj vinterläge själv.")
        }
    }
}

extension Weather: @preconcurrency CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if done != nil && manager.authorizationStatus != .notDetermined { ask() }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard done != nil, let p = locations.last else { return }
        Task { await load(p.coordinate) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        fail("Din plats kunde inte hittas just nu. Försök igen, eller välj vinterläge själv.")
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
                            if on, let t = s.tempTime { Text("Hämtad \(when(t)) från SMHI. Tryck för att uppdatera.").font(.caption).foregroundStyle(.secondary) }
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
