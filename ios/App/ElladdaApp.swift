import SwiftUI
import WidgetKit

@main
struct ElladdaApp: App {
    @State private var model = AppModel()
    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if UserDefaults.standard.string(forKey: "flik") == "widgetar" { WidgetGallery().environment(model) }
            else if UserDefaults.standard.string(forKey: "flik") == "batterier" { BatteryGallery() }
            else { RootView().environment(model).tint(.brand) }
            #else
            RootView().environment(model).tint(.brand)
            #endif
        }
    }
}

@Observable @MainActor
final class AppModel {
    var settings: Settings {
        didSet {
            guard settings != oldValue else { return }
            settings.holdPower()
            settings.save()
            if settings.area != oldValue.area { prices = settings.area.flatMap { PriceService.cached($0) }; failed = false; month30 = [] }
            widgets?.cancel()
            // Reglagen ändrar värdet många gånger i sekunden: widgeten uppdateras när man har slutat dra.
            widgets = Task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { WidgetCenter.shared.reloadAllTimelines() } }
        }
    }
    var prices: Prices?
    var failed = false
    var tab: Tab = .charge
    /// Den som redan har valt elområde ser aldrig välkomstskärmen.
    var welcome: Bool
    let reminder = Reminder()
    let charging = Charging()
    let weather = Locator(instead: "välj vinterläge själv")
    let place = Locator(instead: "välj elområde själv")
    @ObservationIgnored private var opened = Date.distantPast
    let map = MapModel()
    /// De senaste 30 dygnens priser, för kostnaden per månad med kvartspris.
    var month30: [[Double]] = []
    /// Priserna i alla elområden och gårdagens snittpris, för fliken Elpris.
    var others: [Area: Prices] = [:]
    private var yesterday: [String: Double] = [:]
    @ObservationIgnored private var widgets: Task<Void, Never>?

    enum Tab: String { case charge = "ladda", price = "elpris", map = "karta", cars = "bilar", settings = "installningar" }

    init() {
        var s = Settings.load()
        #if DEBUG
        // Skärmbilderna i GitHub Actions startas med t.ex. -flik elpris -bil volvo-ex30-extended-range.
        let args = UserDefaults.standard
        if let t = args.string(forKey: "flik").flatMap(Tab.init) { tab = t }
        if let c = args.string(forKey: "bil") { s.car = c; s.garage = []; s.area = .SE3 }
        if let c = args.string(forKey: "bil2") { s.add(c) }
        if let n = args.string(forKey: "natbolag") { s.powerFee = true; s.network = n }
        if let a = args.string(forKey: "avtal").flatMap(Contract.init) { s.contract = a; s.fixedPrice = 90 }
        if args.bool(forKey: "temp") { s.winter = Winter(temperature: 0) }
        if args.bool(forKey: "omrade") { s.autoArea = true }
        if args.integer(forKey: "valkomst") > 0 { s.area = nil }
        #endif
        s.holdPower()
        welcome = s.area == nil
        settings = s
        prices = s.area.flatMap { PriceService.cached($0) }
        month = MonthFile.cached()
        #if DEBUG
        if let c = s.chosenCar, args.integer(forKey: "laddar") > 0 { charging.sample(args.integer(forKey: "laddar"), car: c, settings: s) }
        #endif
    }

    var car: Car? { settings.chosenCar }
    /// Dygnens snittpriser, som bara hämtas när elavtalet är månadspris.
    var month: MonthFile?

    func fetchTemperature(quiet: Bool = false) {
        weather.temperature(quiet: quiet) { t in
            var s = self.settings
            s.winter = Winter(temperature: t)
            s.tempTime = .now
            self.settings = s
        }
    }

    /// Väljer elområdet där man är och följer med det tills man väljer ett själv.
    func findArea(quiet: Bool = false) {
        place.findArea(quiet: quiet) { area in
            var s = self.settings
            s.area = area
            s.autoArea = true
            self.settings = s
        }
    }
    func choose(_ area: Area) {
        place.cancel()
        var s = settings
        s.area = area
        s.autoArea = false
        settings = s
    }
    /// Varje gång appen öppnas: elområdet och temperaturen där man är, för den som har valt det.
    /// Kommer man tillbaka inom en minut räcker det som redan är hämtat.
    func open() {
        guard -opened.timeIntervalSinceNow > 60 else { return }
        opened = .now
        if settings.autoArea { findArea(quiet: true) }
        if settings.winter.temperature != nil { fetchTemperature(quiet: true) }
    }

    func price(_ a: Area, at now: Date) -> Double? { (a == settings.area ? prices : others[a])?.slot(at: now)?.ore }
    func yesterdayMean(_ now: Date) -> Double? { settings.area.flatMap { yesterday[$0.rawValue + Day.iso(Day.adding(-1, to: now))] } }

    /// Hämtas bara när fliken Elpris visas.
    func loadPriceTab(now: Date = .now) async {
        if let area = settings.area {
            let day = Day.adding(-1, to: now), key = area.rawValue + Day.iso(day)
            if yesterday[key] == nil, let slots = try? await PriceService.day(area, day), !slots.isEmpty {
                yesterday[key] = slots.map(\.ore).reduce(0, +) / Double(slots.count)
            }
        }
        for a in Area.allCases where a != settings.area {
            if let p = await PriceService.any(a, now: now), p != others[a] { others[a] = p }
        }
    }

    func refresh() async {
        // Är appen framme länge hämtas temperaturen om varje timme, om man redan har tillåtit platsen.
        if settings.winter.temperature != nil, -(settings.tempTime ?? .distantPast).timeIntervalSinceNow > 3600 { fetchTemperature(quiet: true) }
        guard let area = settings.area else { return }
        defer { Task { await charging.tick(prices) } }
        if settings.contract == .month, let m = await MonthFile.load(), m != month { month = m }
        do {
            let p = try await PriceService.load(area)
            guard area == settings.area else { return }
            if p != prices { prices = p }
            failed = false
            if settings.contract == .hour {
                let days = await MonthCost.load(area)
                if area == settings.area, days != month30 { month30 = days }
            }
        } catch {
            if area == settings.area, !Task.isCancelled { failed = prices == nil }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            ChargeView().tint(.brand).tabItem { Label("Ladda", systemImage: "bolt.fill") }.tag(AppModel.Tab.charge)
            PriceView().tint(.brand).tabItem { Label("Elpris", systemImage: "chart.bar.fill") }.tag(AppModel.Tab.price)
            MapTab(model: model.map).tint(.brand).tabItem { Label("Karta", systemImage: "map.fill") }.tag(AppModel.Tab.map)
            CarsView().tint(.brand).tabItem { Label("Bilar", systemImage: "car.fill") }.tag(AppModel.Tab.cars)
            SettingsView().tint(.brand).tabItem { Label("Inställningar", systemImage: "gearshape.fill") }.tag(AppModel.Tab.settings)
        }
        // Bara den valda fliken blir blå: innehållet har kvar appens svartvita färg.
        .tint(Color(.systemBlue))
        .sensoryFeedback(.selection, trigger: model.tab)
        // Ett tryck på laddningen på låsskärmen öppnar fliken Ladda.
        .onOpenURL { if $0.scheme == "elladda" { model.tab = .charge } }
        .fullScreenCover(isPresented: $model.welcome) { WelcomeView().environment(model).tint(.brand) }
        #if DEBUG
        .task { if UserDefaults.standard.bool(forKey: "stress") { await model.map.stress(model) } }
        #endif
        .task(id: "\(phase) \(model.settings.area?.rawValue ?? "") \(model.settings.contract.rawValue)") {
            // Priserna hålls färska så länge appen är framme.
            guard phase == .active else { return }
            model.open()
            while !Task.isCancelled {
                await model.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }
}

#if DEBUG
/// Batteriet i alla lägen där siffrorna kan få ont om plats.
private struct BatteryGallery: View {
    private let cases: [(Double, Double)] = [(0, 100), (1, 6), (5, 20), (10, 80), (15, 45), (20, 25), (40, 60), (50, 90), (70, 100), (80, 85), (95, 100)]
    var body: some View {
        VStack(spacing: 3) { ForEach(cases, id: \.0) { a, b in BatteryRange(from: .constant(a), to: .constant(b), live: .constant(nil)) } }
            .padding(.horizontal, 32).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(.secondarySystemGroupedBackground))
    }
}

/// Widgetarna i sina riktiga storlekar, för skärmbilderna i GitHub Actions.
private struct WidgetGallery: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        let now = Date()
        ScrollView {
            if let p = model.prices, let car = model.car {
                let charge = ChargeEntry(date: now, car: car.name, advice: Advice(model.settings, car: car, prices: p, month: nil, now: now), note: "20–80 %")
                let price = PriceEntry(date: now, area: .SE3, prices: PriceHours(p, now: now))
                VStack(spacing: 16) {
                    HStack(spacing: 16) { box(170, 170) { ChargeWidgetView(entry: charge, family: .systemSmall) }; box(170, 170) { PriceWidgetView(entry: price, family: .systemSmall) } }
                    box(364, 170) { PriceWidgetView(entry: price, family: .systemMedium) }
                    box(364, 150) { LiveCard(charge: ChargeAttributes(car: car.name, start: now.addingTimeInterval(-7200), end: now.addingTimeInterval(5400), from: 20, to: 80, later: false), cost: 62.4, done: false) }
                    box(364, 170) { ChargeWidgetView(entry: charge, family: .systemMedium) }
                    HStack(spacing: 12) {
                        ChargeWidgetView(entry: charge, family: .accessoryRectangular).frame(width: 160, height: 72)
                        PriceWidgetView(entry: price, family: .accessoryRectangular).frame(width: 130, height: 72)
                        PriceWidgetView(entry: price, family: .accessoryCircular).frame(width: 58, height: 58)
                    }
                    Text(charge.advice!.spoken(car: car)).font(.footnote)
                    Text(price.prices!.spoken(now: now, area: .SE3)).font(.footnote)
                }
                .padding(.horizontal, 12).padding(.top, 20)
            }
        }
        .frame(maxWidth: .infinity).background(Color(.systemGray4)).task { await model.refresh() }
    }
    private func box(_ w: CGFloat, _ h: CGFloat, @ViewBuilder _ content: () -> some View) -> some View {
        content().padding(16).frame(width: w, height: h).background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 24, style: .continuous))
    }
}
#endif
