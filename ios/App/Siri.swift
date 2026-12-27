import AppIntents

/// Svaren till Siri och appen Genvägar. De räknas ut på telefonen med dina val i Elladda.
struct CheapestChargeIntent: AppIntent {
    static let title: LocalizedStringResource = "Billigast att ladda"
    static let description = IntentDescription("Säger när det är billigast att ladda din elbil och vad det kostar.")

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let text = await answer()
        return .result(value: text, dialog: "\(text)")
    }
    private func answer() async -> String {
        let s = Settings.load(), now = Date()
        guard let area = s.area, let car = s.chosenCar else { return "Öppna Elladda och välj bil och elområde först." }
        guard let prices = await PriceService.any(area, now: now) else { return "Elpriserna kunde inte hämtas just nu." }
        let month = s.contract == .month ? await MonthFile.load(now: now) : nil
        return Advice(s, car: car, prices: prices, month: month, now: now).spoken(car: car)
    }
}

struct PriceNowIntent: AppIntent {
    static let title: LocalizedStringResource = "Elpriset just nu"
    static let description = IntentDescription("Säger elpriset just nu i ditt elområde och när det blir som billigast.")

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let text = await answer()
        return .result(value: text, dialog: "\(text)")
    }
    private func answer() async -> String {
        let now = Date()
        guard let area = Settings.load().area else { return "Öppna Elladda och välj elområde först." }
        guard let prices = await PriceService.any(area, now: now), let hours = PriceHours(prices, now: now) else { return "Elpriserna kunde inte hämtas just nu." }
        return hours.spoken(now: now, area: area)
    }
}

/// Fraserna fungerar direkt när appen är installerad. Apple kräver att appens namn är med.
struct ElladdaShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: CheapestChargeIntent(), phrases: [
            "När är det billigast att ladda med \(.applicationName)",
            "När ska jag ladda bilen med \(.applicationName)",
            "Fråga \(.applicationName) när jag ska ladda",
            "Billigast att ladda i \(.applicationName)"
        ], shortTitle: "Billigast att ladda", systemImageName: "bolt.fill")
        AppShortcut(intent: PriceNowIntent(), phrases: [
            "Vad är elpriset i \(.applicationName)",
            "Fråga \(.applicationName) vad elen kostar",
            "Elpriset just nu i \(.applicationName)"
        ], shortTitle: "Elpriset just nu", systemImageName: "chart.bar.fill")
    }
}
