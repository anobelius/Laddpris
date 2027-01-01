import BackgroundTasks
import SwiftUI
import UserNotifications

/// Kvällsnotisen. Avstängd tills man slår på den i Inställningar. Telefonen räknar ut och skickar den själv, utan server.
/// iOS bestämmer om och när appen får hämta priser i bakgrunden. Hinner den inte kommer en notis som ber en öppna appen.
@MainActor
enum Evening {
    nonisolated static let task = "nu.elladda.app.kvall"
    private static func id(_ day: Date) -> String { "kvall-" + Day.iso(day) }

    static func allow() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) == true
    }

    /// Lägger in de kommande kvällarnas notiser på nytt. Samma id per dag: en ny notis ersätter den gamla.
    static func update(_ s: Settings, prices: Prices?, now: Date = .now) {
        let center = UNUserNotificationCenter.current()
        let plan = EveningNote.plan(s, prices: prices, busy: ChargeLog.load().session?.end, now: now)
        let keep = Set(plan.map { id($0.time) })
        center.removePendingNotificationRequests(withIdentifiers: (0...EveningNote.evenings).map { id(Day.adding($0, to: now)) }.filter { !keep.contains($0) })
        // Gamla råd ska inte ligga kvar bland notiserna.
        center.removeDeliveredNotifications(withIdentifiers: (1...EveningNote.evenings).map { id(Day.adding(-$0, to: now)) })
        for (time, note) in plan {
            let c = UNMutableNotificationContent()
            c.title = note.title
            c.body = note.body
            c.sound = .default
            center.add(UNNotificationRequest(identifier: id(time), content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, time.timeIntervalSince(now)), repeats: false)))
        }
        guard !plan.isEmpty else { return BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: task) }
        let request = BGAppRefreshTaskRequest(identifier: task)
        request.earliestBeginDate = EveningNote.nextFetch(hasTomorrow: prices.map { $0.hasTomorrow && Day.same($0.day, now) } ?? false, now: now)
        try? BGTaskScheduler.shared.submit(request)
    }

    /// Körs av telefonen i bakgrunden.
    static func background() async {
        let s = Settings.load()
        guard s.evening, let area = s.area else { return }
        // Nästa hämtning beställs först, ifall telefonen avbryter den här.
        update(s, prices: PriceService.cached(area))
        let prices = await PriceService.any(area, now: .now)
        guard !Task.isCancelled else { return }
        // Valen kan ha ändrats medan priserna hämtades.
        update(Settings.load(), prices: prices)
    }
}

struct EveningSection: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @State private var denied = false
    /// Notiserna har stängts av i telefonens inställningar efter att kvällsnotisen slogs på.
    @State private var blocked = false

    var body: some View {
        let hourly = model.settings.contract == .hour
        Section {
            Toggle("Kvällsnotis", isOn: Binding { model.settings.evening } set: { on in
                if on { Task { await turnOn() } } else { model.settings.evening = false; model.updateEvening() }
            })
            .tint(.green).disabled(!hourly && !model.settings.evening)
        } header: { SectionTitle("Notiser") } footer: { Group { Text(note(hourly)) }.foregroundStyle(Color.muted) }
        .modifier(DeniedAlert(shown: $denied))
        .task(id: "\(phase) \(model.settings.evening)") {
            let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            blocked = model.settings.evening && status == .denied
        }
    }
    private func turnOn() async {
        guard await Evening.allow() else { denied = true; return }
        model.settings.evening = true
        model.updateEvening()
    }
    private func note(_ hourly: Bool) -> String {
        if !hourly { return "Kvällsnotisen behöver kvartspris. Med ditt elavtal kostar elen lika mycket hela dygnet." }
        if blocked { return "Notiser för Elladda är avstängda i telefonens inställningar, så ingen kvällsnotis kommer." }
        return "Varje kväll kl.\u{a0}19 får du veta när det är billigast att ladda och vad det kostar, räknat på batterinivåerna du har valt på fliken Ladda. "
            + "Har telefonen inte hunnit hämta morgondagens priser får du i stället en påminnelse om att öppna appen. Öppnas appen inte på en vecka kan notiserna sluta komma."
    }
}
