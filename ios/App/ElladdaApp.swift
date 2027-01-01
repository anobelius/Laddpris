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
        .backgroundTask(.appRefresh(Evening.task)) { await Evening.background() }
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
    let place = Locator()
    /// När platsen senast frågades efter.
    @ObservationIgnored private var located = Date.distantPast
    /// Effekten som var vald innan man bytte i kortet om effektavgift, så att den går att välja igen.
    private(set) var previous: (power: Double, settings: Settings, key: String)?
    var previousPower: Double? { previous.flatMap { $0.key == Self.key(settings) ? $0.power : nil } }
    func remember(_ power: Double, _ old: Settings) { previous = (power, old, Self.key(settings)) }
    private static func key(_ s: Settings) -> String { "\(s.car ?? "") \(s.kw) \(s.ownPower) \(s.altCharger ?? "")" }
    @ObservationIgnored private var opened = Date.distantPast
    let map = MapModel()
    /// De senaste 30 dygnens priser, för jämförelsen av elavtal.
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
        if let n = args.string(forKey: "natbolag") { s.network = n }
        if let a = args.string(forKey: "avtal").flatMap(Contract.init) { s.contract = a; s.fixedPrice = 90 }
        if args.bool(forKey: "temp") { s.winter = Winter(temperature: 0); s.foundTemp = 0; s.tempTime = .now }
        if let h = args.string(forKey: "varme").flatMap(Heating.init) { s.fuse = 16; s.heating = h }
        if args.integer(forKey: "klar") > 0 { s.ready = args.integer(forKey: "klar") }
        if args.bool(forKey: "kvall") { s.evening = true }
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
    /// Dygnens snittpriser sedan 2022, för månadspriset, året och historiken.
    var month: MonthFile?

    /// Hittar elområdet och temperaturen där man är. Elområdet följer sedan med tills man väljer ett själv.
    /// quiet: uppdatering utan tryck, av det som man redan har valt att följa.
    func locate(quiet: Bool = false) {
        guard !quiet || settings.autoArea || settings.foundTemp != nil else { return }
        located = .now
        place.find(quiet: quiet) { area, temperature in
            var s = self.settings
            if !quiet || s.autoArea { s.area = area; s.autoArea = true }
            s.found(temperature, use: !quiet)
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
        locate(quiet: true)
    }

    /// Kvällsnotisen räknas om med de senaste valen och priserna.
    func updateEvening() { Evening.update(settings, prices: prices) }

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
        // Är appen framme länge hämtas elområdet och temperaturen om var tionde minut.
        if -located.timeIntervalSinceNow > 600 { locate(quiet: true) }
        guard let area = settings.area else { return }
        #if DEBUG
        // Skärmbilder av sidorna medan priserna hämtas och när de saknas.
        if let state = UserDefaults.standard.string(forKey: "tillstand") { prices = nil; failed = state == "fel"; return }
        #endif
        defer { Task { await charging.tick(prices) } }
        do {
            let p = try await PriceService.load(area)
            guard area == settings.area else { return }
            if p != prices { prices = p }
            failed = false
            // Månadspriset behövs direkt i svaret. Resten är till jämförelserna längre ner.
            if let m = await MonthFile.load(), m != month { month = m }
            let days = await MonthCost.load(area)
            if area == settings.area, !days.isEmpty, days != month30 { month30 = days }
        } catch {
            if area == settings.area, !Task.isCancelled { failed = prices == nil }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @State private var page: WebPage?

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            ChargeView().tabItem { Label("Ladda", systemImage: "bolt.fill") }.tag(AppModel.Tab.charge)
            PriceView().tabItem { Label("Elpris", systemImage: "chart.xyaxis.line") }.tag(AppModel.Tab.price)
            MapTab(model: model.map).tabItem { Label("Karta", systemImage: "map.fill") }.tag(AppModel.Tab.map)
            CarsView().tabItem { Label("Bilar", systemImage: "car.fill") }.tag(AppModel.Tab.cars)
            SettingsView().tabItem { Label("Inställningar", systemImage: "slider.horizontal.3") }.tag(AppModel.Tab.settings)
        }
        .tint(.brand)
        // Länkar öppnas inne i appen i stället för i Safari.
        .environment(\.openURL, OpenURLAction { url in
            guard url.scheme == "https" else { return .systemAction }
            page = WebPage(url: url)
            return .handled
        })
        .sheet(item: $page) { Safari(url: $0.url).ignoresSafeArea() }
        // Hela talet markeras, så att det nya kan skrivas direkt utan att sudda.
        .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { n in
            guard let field = n.object as? UITextField, field.keyboardType == .decimalPad else { return }
            DispatchQueue.main.async { field.selectAll(nil) }
        }
        .sensoryFeedback(.selection, trigger: model.tab)
        // Ett tryck på laddningen på låsskärmen öppnar fliken Ladda.
        .onOpenURL { if $0.scheme == "elladda" { model.tab = .charge } }
        .fullScreenCover(isPresented: $model.welcome) { WelcomeView().environment(model).tint(.brand) }
        // Det som ändrades nyss ska med i kvällens notis.
        .onChange(of: phase) { if phase == .background { model.updateEvening() } }
        #if DEBUG
        .task { if UserDefaults.standard.bool(forKey: "stress") { await model.map.stress(model) } }
        #endif
        .task(id: "\(phase) \(model.settings.area?.rawValue ?? "") \(model.settings.contract.rawValue)") {
            // Priserna hålls färska så länge appen är framme.
            guard phase == .active else { return }
            model.open()
            while !Task.isCancelled {
                await model.refresh()
                if !Task.isCancelled { model.updateEvening() }
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }
}

#if DEBUG
/// Batteriet i alla lägen där siffrorna kan få ont om plats.
private struct BatteryGallery: View {
    /// Bredden på en vanlig iPhone, på den minsta (375 punkter) och med förstorad skärm (320 punkter).
    private let cases: [(Double, Double, CGFloat)] = [(0, 100, 326), (5, 20, 326), (10, 80, 326), (40, 60, 326), (20, 70, 303), (10, 60, 303), (80, 90, 303), (20, 80, 248), (30, 70, 248), (0, 50, 248), (40, 75, 248)]
    var body: some View {
        VStack(spacing: 3) { ForEach(cases.indices, id: \.self) { i in let (a, b, w) = cases[i]; BatteryRange(from: .constant(a), to: .constant(b), live: .constant(nil)).frame(width: w) } }
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.card)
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
                    HStack(spacing: 16) { box(170, 170, .djup) { ChargeWidgetView(entry: charge, family: .systemSmall) }; box(170, 170) { PriceWidgetView(entry: price, family: .systemSmall) } }
                    box(364, 170) { PriceWidgetView(entry: price, family: .systemMedium) }
                    box(364, 150, .djup) { LiveCard(charge: ChargeAttributes(car: car.name, start: now.addingTimeInterval(-7200), end: now.addingTimeInterval(5400), from: 20, to: 80, later: false), cost: 62.4, done: false) }
                    box(364, 170, .djup) { ChargeWidgetView(entry: charge, family: .systemMedium) }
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
    private func box(_ w: CGFloat, _ h: CGFloat, _ color: Color = .card, @ViewBuilder _ content: () -> some View) -> some View {
        content().padding(16).frame(width: w, height: h).background(color, in: .rect(cornerRadius: 24, style: .continuous))
    }
}
#endif
