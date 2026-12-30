import MapKit
import SwiftUI

/// Kartan med laddstationer, ritad av Apple Kartor.
@Observable @MainActor
final class MapModel: NSObject {
    /// Skapas först när fliken öppnas, och bara en gång.
    @ObservationIgnored private(set) lazy var map = makeMap()
    @ObservationIgnored private let location = CLLocationManager()
    @ObservationIgnored private var wantsLocation = false
    @ObservationIgnored private var started = false
    @ObservationIgnored private var groups = StationGroups([])
    /// Det som ligger på kartan just nu, och för vilken nivå och yta det räknades ut.
    @ObservationIgnored private var shown: [String: MKAnnotation] = [:]
    @ObservationIgnored private var drawn: (level: Int, area: MKMapRect)?
    @ObservationIgnored private var waiting = false
    /// Kartans mitt när den öppnades. Har man hunnit flytta kartan hoppar den inte till din plats av sig själv.
    @ObservationIgnored private var startCenter: CLLocationCoordinate2D?

    private(set) var stations: [Station] = []
    var selected: Station?
    var listing = false
    var onlyFast = false { didSet { if onlyFast != oldValue { show() } } }
    var message: String?
    private(set) var here: CLLocation?

    static let sweden = MKCoordinateRegion(center: .init(latitude: 62.3, longitude: 16.8), span: .init(latitudeDelta: 15, longitudeDelta: 14))

    #if DEBUG
    static var created = 0
    #endif

    override init() {
        super.init()
        location.delegate = self
        location.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    private func makeMap() -> MKMapView {
        #if DEBUG
        Self.created += 1
        #endif
        // En riktig storlek från början. Med noll i bredd räknar MapKit fel på utsnittet och kartan kan bli tom.
        let map = MKMapView(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
        map.delegate = self
        map.isPitchEnabled = false
        // Dämpade färger och inga butiker, så att laddstationerna syns tydligt.
        let look = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
        look.pointOfInterestFilter = .excludingAll
        map.preferredConfiguration = look
        map.showsCompass = false
        map.setRegion(Self.sweden, animated: false)
        map.register(PinView.self, forAnnotationViewWithReuseIdentifier: "station")
        map.register(GroupView.self, forAnnotationViewWithReuseIdentifier: "group")
        return map
    }

    func start() async {
        guard !started else { return }
        started = true
        // Har man redan sagt ja till plats börjar kartan där man är. Annars frågar vi först när man trycker på knappen.
        if [.authorizedWhenInUse, .authorizedAlways].contains(location.authorizationStatus) { startCenter = map.centerCoordinate; locate() }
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

    /// Nya stationer eller nytt filter.
    private func show() {
        if onlyFast, selected?.fast == false { selected = nil }
        groups = StationGroups(onlyFast ? stations.filter(\.fast) : stations)
        drawn = nil
        draw()
    }

    /// Lägger ut det som syns och lite runt om. Bara skillnaden ändras, så att nålarna inte blinkar.
    private func draw() {
        let seen = map.visibleMapRect, width = map.bounds.width
        guard width > 0, seen.size.width > 0 else { return }
        let level = StationGroups.level(scale: seen.size.width / width)
        if let drawn, drawn.level == level, drawn.area.contains(seen) { return }
        let area = seen.insetBy(dx: -seen.size.width / 2, dy: -seen.size.height / 2)
        drawn = (level, area)
        let wanted = Dictionary(groups.at(level).lazy.filter { area.contains($0.center) }.map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
        // En nål vars station har fått nya uppgifter byts också ut.
        let old = shown.filter { key, a in
            guard let g = wanted[key] else { return true }
            return (a as? Pin).map { $0.station != g.members[0] } ?? false
        }
        old.keys.forEach { shown[$0] = nil }
        var new: [MKAnnotation] = []
        for (key, g) in wanted where shown[key] == nil {
            let a: MKAnnotation = g.members.count == 1 ? Pin(g.members[0]) : Group(g)
            shown[key] = a
            new.append(a)
        }
        if !old.isEmpty { map.removeAnnotations(Array(old.values)) }
        if !new.isEmpty { map.addAnnotations(new) }
    }

    func go(to c: CLLocationCoordinate2D, meters: Double, animated: Bool = true) {
        guard CLLocationCoordinate2DIsValid(c) else { return }
        map.setRegion(MKCoordinateRegion(center: c, latitudinalMeters: meters, longitudinalMeters: meters), animated: animated)
    }

    func open(_ s: Station) {
        close()
        go(to: s.coordinate, meters: 1500)
        selected = s
    }
    func close() {
        selected = nil
        map.selectedAnnotations.forEach { map.deselectAnnotation($0, animated: true) }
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

    func showMe() { startCenter = nil; locate() }
    private func locate() {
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
        close()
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
        guard wantsLocation else { return }
        wantsLocation = false
        let c = map.centerCoordinate
        if let s = startCenter, abs(s.latitude - c.latitude) > 0.01 || abs(s.longitude - c.longitude) > 0.01 { startCenter = nil; return }
        startCenter = nil
        go(to: p.coordinate, meters: 6000)
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if wantsLocation, (error as? CLError)?.code != .denied { message = "Din plats kunde inte hittas just nu. Försök igen om en stund." }
        wantsLocation = false
    }
}

extension MapModel: @preconcurrency MKMapViewDelegate {
    /// Anropas ofta medan man drar och zoomar. Kartan ändras efteråt, inte mitt i MapKits eget arbete.
    func mapViewDidChangeVisibleRegion(_ mapView: MKMapView) {
        guard !waiting else { return }
        waiting = true
        Task { waiting = false; draw() }
    }
    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) { mapViewDidChangeVisibleRegion(mapView) }
    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if annotation is Pin { return mapView.dequeueReusableAnnotationView(withIdentifier: "station", for: annotation) }
        return annotation is Group ? mapView.dequeueReusableAnnotationView(withIdentifier: "group", for: annotation) : nil
    }
    func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
        if let pin = annotation as? Pin { selected = pin.station; return }
        guard let group = annotation as? Group else { return }
        // Kartan får inte flyttas mitt i MapKits egen hantering av trycket.
        Task { mapView.deselectAnnotation(group, animated: false); zoom(to: group.members.map(\.coordinate), center: group.coordinate) }
    }
    /// Tryck bredvid nålen stänger rutan. Försvinner nålen för att man zoomar ut är rutan kvar.
    func mapView(_ mapView: MKMapView, didDeselect annotation: MKAnnotation) {
        if let pin = annotation as? Pin, pin.station == selected, shown[pin.station.id] === pin { selected = nil }
    }
    private func zoom(to members: [CLLocationCoordinate2D], center: CLLocationCoordinate2D) {
        let rect = members.reduce(MKMapRect.null) { $0.union(MKMapRect(origin: MKMapPoint($1), size: MKMapSize(width: 1, height: 1))) }
        if rect.size.width >= 3000 || rect.size.height >= 3000 {
            map.setVisibleMapRect(rect, edgePadding: .init(top: 150, left: 50, bottom: 130, right: 50), animated: true)
        } else if map.region.span.latitudeDelta > 0.008 {
            go(to: center, meters: 400) // nästan samma ställe: zooma ändå in så att de går isär
        } else { listing = true } // helt samma ställe: visa dem i listan
    }
}

final class Pin: NSObject, MKAnnotation {
    let station: Station
    let coordinate: CLLocationCoordinate2D
    var title: String? { station.name }
    init(_ s: Station) { station = s; coordinate = s.coordinate }
}

private final class Group: NSObject, MKAnnotation {
    let members: [Station]
    let coordinate: CLLocationCoordinate2D
    init(_ g: StationGroup) { members = g.members; coordinate = g.center.coordinate }
}

private final class PinView: MKMarkerAnnotationView {
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        displayPriority = .required
        titleVisibility = .adaptive
    }
    required init?(coder: NSCoder) { nil }
    override func prepareForDisplay() {
        super.prepareForDisplay()
        guard let pin = annotation as? Pin else { return }
        // Sätts varje gång: MapKit tömmer bilden när en nål återanvänds och visar då en vanlig kartnål.
        glyphImage = UIImage(systemName: "bolt.fill")
        color(fast: pin.station.fast)
        accessibilityLabel = pin.station.name + ", " + pin.station.kind
    }
}

private final class GroupView: MKMarkerAnnotationView {
    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        displayPriority = .required
        titleVisibility = .hidden
        subtitleVisibility = .hidden
    }
    required init?(coder: NSCoder) { nil }
    override func prepareForDisplay() {
        super.prepareForDisplay()
        guard let g = annotation as? Group else { return }
        glyphText = "\(g.members.count)"
        color(fast: g.members.allSatisfy(\.fast))
        accessibilityLabel = "\(g.members.count) laddstationer"
    }
}

private extension MKMarkerAnnotationView {
    /// Sajtens gröna är vanlig laddning. En grupp är orange bara när alla i den är snabbladdare.
    func color(fast: Bool) {
        markerTintColor = fast ? .fastCharger : .slowCharger
        glyphTintColor = fast ? .white : UIColor(Color.onBrand)
    }
}

extension UIColor {
    static let slowCharger = UIColor(Color.brand)
    /// Snabbladdare är orange, som på sajten, så att de inte förväxlas med din blå plats.
    static let fastCharger = UIColor(red: 194 / 255, green: 65 / 255, blue: 12 / 255, alpha: 1)
}

private struct AppleMap: UIViewRepresentable {
    let model: MapModel
    func makeUIView(context: Context) -> MKMapView { model.map }
    func updateUIView(_ view: MKMapView, context: Context) {}
}

struct MapTab: View {
    /// Skapas en gång av AppModel. Ligger den här som @State skapas en ny Apple-karta varje gång vyn ritas om.
    let model: MapModel
    @State private var query = ""
    @FocusState private var searching: Bool

    var body: some View {
        @Bindable var model = model
        AppleMap(model: model).ignoresSafeArea()
            .overlay(alignment: .top) { controls }
            .overlay(alignment: .bottom) {
                VStack(spacing: 12) {
                    HStack(alignment: .bottom) {
                        Link("Laddstationer © OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
                            .font(.caption2).tint(.secondary).padding(.horizontal, 8).padding(.vertical, 3)
                            .background(.thinMaterial, in: .capsule)
                        Spacer()
                        Button { model.showMe() } label: {
                            Image(systemName: "location.fill").font(.title3).foregroundStyle(Color.brand).frame(width: 50, height: 50).background(Color.card, in: .circle)
                                .overlay { Circle().strokeBorder(Color.line, lineWidth: 1) }.shadow(color: .black.opacity(0.12), radius: 8, y: 3)
                        }
                        .accessibilityLabel("Visa min plats")
                    }
                    // En ruta på kartan i stället för ett blad, så att man kan trycka på nästa station direkt.
                    if let s = model.selected {
                        StationCard(station: s, distance: model.here.map { s.distance(from: $0) }) { model.close() }
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
                // Ovanför Apples egen text och länk i kartans nederkant, som måste synas.
                .padding(.horizontal, 12).padding(.bottom, 34)
                .animation(.snappy, value: model.selected)
            }
            .task { await model.start() }
            .sheet(isPresented: $model.listing) { NearestList(model: model) }
            .alert("Kartan", isPresented: Binding(get: { model.message != nil }, set: { if !$0 { model.message = nil } })) {
                Button("OK") {}
            } message: { Text(model.message ?? "") }
            .sensoryFeedback(.selection, trigger: model.selected)
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(Color.muted).accessibilityHidden(true)
                TextField("Sök ort eller plats", text: $query).focused($searching).submitLabel(.search).autocorrectionDisabled()
                    .onSubmit { Task { await model.search(query) } }
                if !query.isEmpty {
                    Button { query = ""; searching = true } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted) }
                        .accessibilityLabel("Rensa")
                }
            }
            .padding(.horizontal, 16).frame(minHeight: 50)
            .background(Color.card, in: .rect(cornerRadius: 16, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.line, lineWidth: 1) }.shadow(color: .black.opacity(0.1), radius: 8, y: 3)
            .contentShape(.rect).onTapGesture { searching = true }
            HStack(spacing: 8) {
                chip("Bara snabbladdare", "bolt.fill", on: model.onlyFast) { model.onlyFast.toggle() }
                    .accessibilityAddTraits(model.onlyFast ? .isSelected : [])
                chip("Närmaste", "list.bullet", on: false) { searching = false; model.listing = true }
            }
        }
        .padding(.horizontal, 16).padding(.top, 8)
        .sensoryFeedback(.selection, trigger: model.onlyFast)
    }

    private func chip(_ title: String, _ icon: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon).font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(height: 44)
                .foregroundStyle(on ? Color.onBrand : .ink)
                .background(on ? Color.brand : .card, in: .capsule)
                .overlay { if !on { Capsule().strokeBorder(Color.line, lineWidth: 1) } }.shadow(color: .black.opacity(0.1), radius: 6, y: 2).contentShape(.capsule)
        }
        .buttonStyle(.plain)
    }
}

private struct StationCard: View {
    let station: Station
    let distance: Double?
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(station.kind).font(.subheadline.weight(.semibold)).foregroundStyle(station.fast ? Color(.fastCharger) : .brand)
                    Text(station.name).rubrik(21, .title3).foregroundStyle(Color.ink).lineLimit(2)
                }
                Spacer()
                Button(action: close) { Image(systemName: "xmark.circle.fill").font(.title2).foregroundStyle(Color.muted).frame(width: 44, height: 44) }.accessibilityLabel("Stäng").padding(.top, -10).padding(.trailing, -10)
            }
            Text([distance.map { Station.text(meters: $0) + " från dig" } ?? "", station.network, station.sockets, station.extra].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline).foregroundStyle(Color.muted).lineLimit(4)
            Button {
                let item = MKMapItem(placemark: MKPlacemark(coordinate: station.coordinate))
                item.name = station.name
                item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDriving])
            } label: {
                Label("Vägbeskrivning", systemImage: "arrow.triangle.turn.up.right.diamond.fill")
            }
            .buttonStyle(MainButton()).padding(.top, 6)
            Text("Kartan visar inte om laddaren är ledig.").font(.caption).foregroundStyle(Color.muted)
        }
        .padding(18).panel(24)
        .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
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
                                    Text(s.name).fontWeight(.medium).foregroundStyle(Color.ink)
                                    Text([s.kind, s.network].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(Color.muted)
                                }
                                Spacer()
                                Text(Station.text(meters: d)).font(.subheadline).foregroundStyle(Color.muted).monospacedDigit()
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain).listRowBackground(Color.card)
                    }
                } header: { Text(model.fromHere ? "Från din plats" : "Från kartans mitt") } footer: { Group { Text("Laddstationer © OpenStreetMap contributors. Nya stationer kan saknas.") }.foregroundStyle(Color.muted) }
            }
            .scrollContentBackground(.hidden).background(Color.bg)
            .overlay {
                if model.stations.isEmpty { ContentUnavailableView("Laddstationerna laddas", systemImage: "bolt.fill", description: Text("Stäng listan och försök igen om en stund.")) }
            }
            .navigationTitle("Närmaste").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
        .tint(.brand)
    }
}

#if DEBUG
extension MapModel {
    /// Pressar kartan i GitHub Actions: byter flik, zoomar, väljer stationer och filtrerar om och om igen.
    func stress(_ app: AppModel) async {
        let out = URL.documentsDirectory.appending(path: "stress.txt")
        func memory() -> Int {
            var info = task_vm_info_data_t(), n = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
            _ = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(n)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &n) } }
            return Int(info.phys_footprint / 1_048_576)
        }
        while stations.isEmpty { try? await Task.sleep(for: .milliseconds(200)) }
        try? await Task.sleep(for: .seconds(4))
        let before = memory(), clock = ContinuousClock(), started = clock.now
        var peak = before, slowest = Duration.zero, slowStep = 0, kinds = [Double](repeating: 0, count: 6)
        for i in 0..<150 {
            // Läget skrivs varje steg, så att loggen visar var det tog stopp om appen hänger sig eller kraschar.
            try? "steg \(i), \(started.duration(to: clock.now).components.seconds) s, minne \(memory()) MB".write(to: URL.documentsDirectory.appending(path: "stress-steg.txt"), atomically: true, encoding: .utf8)
            let s = stations[(i * 977) % stations.count], step = clock.now
            switch i % 6 {
            case 0: open(s)
            case 1: onlyFast.toggle()
            case 2: if let a = map.annotations(in: map.visibleMapRect).compactMap({ $0 as? MKAnnotation }).randomElement() { map.selectAnnotation(a, animated: true); mapView(map, didSelect: a) }
            case 3: go(to: s.coordinate, meters: Double(2000 * (1 + i % 40)))
            case 4: app.tab = i % 12 == 4 ? .settings : .charge; for v in 0..<10 { app.settings.from = Double(v * 5) }
            default: app.tab = .map; listing = i % 4 == 1; map.setRegion(Self.sweden, animated: true)
            }
            try? await Task.sleep(for: .milliseconds(200))
            let took = step.duration(to: clock.now)
            let sec = Double(took.components.seconds) + Double(took.components.attoseconds) / 1e18
            kinds[i % 6] = max(kinds[i % 6], (sec * 10).rounded() / 10)
            if took > slowest { slowest = took; slowStep = i }
            listing = false
            peak = max(peak, memory())
        }
        // Till sist ska hela Sverige synas, med nålar.
        app.tab = .map
        map.setRegion(Self.sweden, animated: true)
        try? await Task.sleep(for: .seconds(4))
        guard map.annotations.count > 15 else { return }
        try? "klar, 150 steg, kartor \(Self.created), minne \(before) till \(memory()) MB, högst \(peak) MB, \(started.duration(to: clock.now).components.seconds) s, längsta steget nr \(slowStep) tog \(slowest), längst per sort \(kinds), nålar \(map.annotations.count)".write(to: out, atomically: true, encoding: .utf8)
    }
}
#endif
