import SwiftUI
import WidgetKit

@main
struct ElladdaApp: App {
    @State private var model = AppModel()
    var body: some Scene {
        WindowGroup { RootView().environment(model).tint(.brand) }
    }
}

@Observable @MainActor
final class AppModel {
    var settings: Settings {
        didSet {
            guard settings != oldValue else { return }
            settings.save()
            if settings.area != oldValue.area { prices = settings.area.flatMap { PriceService.cached($0) }; failed = false }
            widgets?.cancel()
            // Reglagen ändrar värdet många gånger i sekunden: widgeten uppdateras när man har slutat dra.
            widgets = Task { try? await Task.sleep(for: .seconds(1)); if !Task.isCancelled { WidgetCenter.shared.reloadAllTimelines() } }
        }
    }
    var prices: Prices?
    var failed = false
    var tab: Tab = .charge
    @ObservationIgnored private var widgets: Task<Void, Never>?

    enum Tab: String { case charge = "ladda", price = "elpris", map = "karta", cars = "bilar", settings = "installningar" }

    init() {
        var s = Settings.load()
        #if DEBUG
        // Skärmbilderna i GitHub Actions startas med t.ex. -flik elpris -bil volvo-ex30-extended-range.
        let args = UserDefaults.standard
        if let t = args.string(forKey: "flik").flatMap(Tab.init) { tab = t }
        if let t = args.string(forKey: "tema").flatMap(Theme.init) { s.theme = t }
        if let c = args.string(forKey: "bil") { s.car = c; s.area = .SE3 }
        #endif
        settings = s
        prices = s.area.flatMap { PriceService.cached($0) }
    }

    var car: Car? { Car.find(settings.car) }

    func refresh() async {
        guard let area = settings.area else { return }
        do {
            let p = try await PriceService.load(area)
            guard area == settings.area else { return }
            if p != prices { prices = p }
            failed = false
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
            ChargeView().tabItem { Label("Ladda", systemImage: "bolt.fill") }.tag(AppModel.Tab.charge)
            PriceView().tabItem { Label("Elpris", systemImage: "chart.bar.fill") }.tag(AppModel.Tab.price)
            MapTab().tabItem { Label("Karta", systemImage: "map.fill") }.tag(AppModel.Tab.map)
            CarsView().tabItem { Label("Bilar", systemImage: "car.fill") }.tag(AppModel.Tab.cars)
            SettingsView().tabItem { Label("Inställningar", systemImage: "gearshape.fill") }.tag(AppModel.Tab.settings)
        }
        .sensoryFeedback(.selection, trigger: model.tab)
        .onChange(of: model.settings.theme, initial: true) { _, theme in
            // Sätts på fönstret, så att även kartan och rutor som ligger överst byter direkt.
            for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                scene.windows.forEach { $0.overrideUserInterfaceStyle = theme == .light ? .light : theme == .dark ? .dark : .unspecified }
            }
        }
        .task(id: "\(phase) \(model.settings.area?.rawValue ?? "")") {
            // Priserna hålls färska så länge appen är framme.
            guard phase == .active else { return }
            while !Task.isCancelled {
                await model.refresh()
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }
}
