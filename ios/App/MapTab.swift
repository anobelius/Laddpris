import MapKit
import SwiftUI

/// Kartan med laddstationer, ritad av Apple Kartor.
@Observable @MainActor
final class MapModel: NSObject {
    @ObservationIgnored let map = MKMapView()
    @ObservationIgnored private let location = CLLocationManager()
    @ObservationIgnored private var wantsLocation = false
    @ObservationIgnored private var started = false

    private(set) var stations: [Station] = []
    var selected: Station? { didSet { if selected == nil { map.selectedAnnotations.forEach { map.deselectAnnotation($0, animated: true) } } } }
    var onlyFast = false { didSet { if onlyFast != oldValue { show() } } }
    var message: String?
    private(set) var here: CLLocation?

    static let sweden = MKCoordinateRegion(center: .init(latitude: 62.3, longitude: 16.8), span: .init(latitudeDelta: 15, longitudeDelta: 14))

    override init() {
        super.init()
        map.delegate = self
        map.isPitchEnabled = false
        // Dämpade färger och inga butiker, så att laddstationerna syns tydligt.
        let look = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
        look.pointOfInterestFilter = .excludingAll
        map.preferredConfiguration = look
        map.showsCompass = false
        map.setRegion(Self.sweden, animated: false)
        map.register(PinView.self, forAnnotationViewWithReuseIdentifier: "station")
        map.register(ClusterView.self, forAnnotationViewWithReuseIdentifier: MKMapViewDefaultClusterAnnotationViewReuseIdentifier)
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    func start() async {
        guard !started else { return }
        started = true
        // Har man redan sagt ja till plats börjar kartan där man är. Annars frågar vi först när man trycker på knappen.
        if [.authorizedWhenInUse, .authorizedAlways].contains(location.authorizationStatus) { locate() }
        stations = await Task.detached { StationStore.local() }.value
        show()
        #if DEBUG
        if let p = UserDefaults.standard.string(forKey: "ort")?.split(separator: "/").compactMap({ Double($0) }), p.count == 2 {
            go(to: .init(latitude: p[0], longitude: p[1]), meters: 4000, animated: false)
            selected = nearest(1).first?.0
        }
        #endif
        if let new = await StationStore.fetch() { stations = new; show() }
    }

    private func show() {
        map.removeAnnotations(map.annotations.filter { $0 is Pin })
        map.addAnnotations(stations.filter { !onlyFast || $0.fast }.map(Pin.init))
    }

    func go(to c: CLLocationCoordinate2D, meters: Double, animated: Bool = true) {
        map.setRegion(MKCoordinateRegion(center: c, latitudinalMeters: meters, longitudinalMeters: meters), animated: animated)
    }

    func open(_ s: Station) {
        go(to: s.coordinate, meters: 1500)
        selected = s
    }

    /// De närmaste stationerna, från din plats om kartan visar den och annars från kartans mitt.
    func nearest(_ n: Int) -> [(Station, Double)] {
        let from = origin
        return stations.lazy.filter { !self.onlyFast || $0.fast }.map { ($0, $0.distance(from: from)) }.sorted { $0.1 < $1.1 }.prefix(n).map { $0 }
    }
    var fromHere: Bool { here.map { map.visibleMapRect.contains(MKMapPoint($0.coordinate)) } ?? false }
    private var origin: CLLocation {
        if let here, fromHere { return here }
        return CLLocation(latitude: map.centerCoordinate.latitude, longitude: map.centerCoordinate.longitude)
    }

    func locate() {
        wantsLocation = true
        switch location.authorizationStatus {
        case .notDetermined: location.requestWhenInUseAuthorization()
        case .denied, .restricted: message = "Appen får inte använda din plats. Du kan ändra det i telefonens inställningar under Elladda."
        default:
            map.showsUserLocation = true
            location.requestLocation()
        }
    }

    func search(_ text: String) async {
        let q = text.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return }
        let r = MKLocalSearch.Request()
        r.naturalLanguageQuery = q
        r.region = Self.sweden
        let items = (try? await MKLocalSearch(request: r).start().mapItems) ?? []
        guard let hit = items.first(where: { $0.placemark.isoCountryCode == "SE" }) else {
            message = "Hittade inte \"\(q)\" i Sverige. Kontrollera stavningen och att du har nät."
            return
        }
        selected = nil
        go(to: hit.placemark.coordinate, meters: 12_000)
    }
}

extension MapModel: @preconcurrency CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if wantsLocation && manager.authorizationStatus != .notDetermined { locate() }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let p = locations.last else { return }
        here = p
        if wantsLocation { wantsLocation = false; go(to: p.coordinate, meters: 6000) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if wantsLocation, (error as? CLError)?.code != .denied { message = "Din plats kunde inte hittas just nu. Försök igen om en stund." }
        wantsLocation = false
    }
}

extension MapModel: @preconcurrency MKMapViewDelegate {
    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        annotation is Pin ? mapView.dequeueReusableAnnotationView(withIdentifier: "station", for: annotation) : nil
    }
    func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
        if let pin = annotation as? Pin {
            selected = pin.station
        } else if let cluster = annotation as? MKClusterAnnotation {
            mapView.deselectAnnotation(cluster, animated: false)
            let points = cluster.memberAnnotations.map { MKMapRect(origin: MKMapPoint($0.coordinate), size: MKMapSize(width: 1, height: 1)) }
            let rect = points.reduce(MKMapRect.null) { $0.union($1) }
            // Stationer på nästan samma ställe: zooma ändå in så att de går isär.
            if rect.size.width < 3000 && rect.size.height < 3000 { go(to: cluster.coordinate, meters: 400) }
            else { mapView.setVisibleMapRect(rect, edgePadding: .init(top: 150, left: 50, bottom: 130, right: 50), animated: true) }
        }
    }
}

final class Pin: NSObject, MKAnnotation {
    let station: Station
    let coordinate: CLLocationCoordinate2D
    var title: String? { station.name }
    init(_ s: Station) { station = s; coordinate = s.coordinate }
}

private final class PinView: MKMarkerAnnotationView {
    override var annotation: MKAnnotation? { didSet { setUp() } }
    private func setUp() {
        guard let pin = annotation as? Pin else { return }
        clusteringIdentifier = "station"
        glyphImage = UIImage(systemName: "bolt.fill")
        markerTintColor = pin.station.fast ? .fastCharger : UIColor(.brand)
        glyphTintColor = traitCollection.userInterfaceStyle == .dark && !pin.station.fast ? .black : .white
        titleVisibility = .adaptive
        displayPriority = .defaultHigh
        accessibilityLabel = pin.station.name + ", " + pin.station.kind
    }
    override func prepareForDisplay() { super.prepareForDisplay(); setUp() }
}

private final class ClusterView: MKMarkerAnnotationView {
    override func prepareForDisplay() {
        super.prepareForDisplay()
        guard let c = annotation as? MKClusterAnnotation else { return }
        markerTintColor = UIColor(.brand)
        glyphText = "\(c.memberAnnotations.count)"
        glyphTintColor = traitCollection.userInterfaceStyle == .dark ? .black : .white
        titleVisibility = .hidden
        subtitleVisibility = .hidden
        displayPriority = .required
        accessibilityLabel = "\(c.memberAnnotations.count) laddstationer"
    }
}

extension UIColor {
    /// Snabbladdare är orange, som på sajten, så att de inte förväxlas med din blå plats.
    static let fastCharger = UIColor(red: 194 / 255, green: 65 / 255, blue: 12 / 255, alpha: 1)
}

private struct AppleMap: UIViewRepresentable {
    let model: MapModel
    func makeUIView(context: Context) -> MKMapView { model.map }
    func updateUIView(_ view: MKMapView, context: Context) {}
}

struct MapTab: View {
    @State private var model = MapModel()
    @State private var query = ""
    @State private var listing = false
    @FocusState private var searching: Bool

    var body: some View {
        @Bindable var model = model
        AppleMap(model: model).ignoresSafeArea()
            .overlay(alignment: .top) { controls }
            .overlay(alignment: .bottomTrailing) {
                Button { model.locate() } label: {
                    Image(systemName: "location.fill").font(.title3).frame(width: 50, height: 50).glass(in: .circle)
                }
                .accessibilityLabel("Visa min plats")
                .padding(.trailing, 16).padding(.bottom, 34)
            }
            .overlay(alignment: .bottomLeading) {
                // Ovanför Apples egen text och länk i kartans nederkant, som måste synas.
                Link("Laddstationer © OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
                    .font(.caption2).tint(.secondary).padding(.horizontal, 8).padding(.vertical, 3)
                    .background(.thinMaterial, in: .capsule).padding(.leading, 12).padding(.bottom, 34)
            }
            .task { await model.start() }
            .sheet(item: $model.selected) { s in
                StationView(station: s, distance: model.here.map { s.distance(from: $0) })
                    .presentationDetents([.height(300), .medium]).presentationDragIndicator(.visible)
                    .presentationBackgroundInteraction(.enabled(upThrough: .medium))
            }
            .sheet(isPresented: $listing) { NearestList(model: model) }
            .alert("Kartan", isPresented: Binding(get: { model.message != nil }, set: { if !$0 { model.message = nil } })) {
                Button("OK") {}
            } message: { Text(model.message ?? "") }
            .sensoryFeedback(.selection, trigger: model.selected)
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                TextField("Sök ort eller plats", text: $query).focused($searching).submitLabel(.search).autocorrectionDisabled()
                    .onSubmit { Task { await model.search(query) } }
                if !query.isEmpty {
                    Button { query = ""; searching = true } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                        .accessibilityLabel("Rensa")
                }
            }
            .padding(.horizontal, 16).frame(height: 48).glass(in: .capsule)
            HStack(spacing: 8) {
                chip("Bara snabbladdare", "bolt.fill", on: model.onlyFast) { model.onlyFast.toggle() }
                    .accessibilityAddTraits(model.onlyFast ? .isSelected : [])
                chip("Närmaste", "list.bullet", on: false) { searching = false; model.selected = nil; listing = true }
            }
        }
        .padding(.horizontal, 16).padding(.top, 8)
        .sensoryFeedback(.selection, trigger: model.onlyFast)
    }

    private func chip(_ title: String, _ icon: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(height: 40)
                .foregroundStyle(on ? Color(.systemBackground) : .primary)
                .background(on ? Color.brand : .clear, in: .capsule).glass(in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

private struct StationView: View {
    let station: Station
    let distance: Double?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(station.kind).font(.subheadline.weight(.semibold)).foregroundStyle(station.fast ? Color(.fastCharger) : .brand)
                Text(station.name).font(.title2.bold())
                ForEach([distance.map { Station.text(meters: $0) + " från dig" } ?? "", station.network, station.sockets, station.extra].filter { !$0.isEmpty }, id: \.self) {
                    Text($0).foregroundStyle(.secondary)
                }
                Button {
                    let item = MKMapItem(placemark: MKPlacemark(coordinate: station.coordinate))
                    item.name = station.name
                    item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving])
                } label: {
                    Label("Vägbeskrivning", systemImage: "arrow.triangle.turn.up.right.diamond.fill").font(.headline).frame(maxWidth: .infinity, minHeight: 32)
                }
                .buttonStyle(.borderedProminent).foregroundStyle(Color(.systemBackground)).padding(.top, 6)
                Text("Kartan visar inte om laddaren är ledig.").font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.top, 28).padding(.bottom, 20)
        }
    }
}

private struct NearestList: View {
    let model: MapModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(model.nearest(25), id: \.0.id) { s, d in
                        Button { dismiss(); model.open(s) } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Image(systemName: "bolt.fill").foregroundStyle(s.fast ? Color(.fastCharger) : .brand).accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(s.name)
                                    Text([s.kind, s.network].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(Station.text(meters: d)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                } header: { Text(model.fromHere ? "Från din plats" : "Från kartans mitt") } footer: { Text("Laddstationer © OpenStreetMap contributors. Nya stationer kan saknas.") }
            }
            .navigationTitle("Närmaste").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
    }
}

extension View {
    /// Glas på iOS 26 och frostat material på äldre versioner.
    @ViewBuilder func glass(in shape: some Shape) -> some View {
        if #available(iOS 26, *) { glassEffect(.regular.interactive(), in: shape) }
        else { background(.regularMaterial, in: shape).shadow(color: .black.opacity(0.12), radius: 6, y: 2) }
    }
}
