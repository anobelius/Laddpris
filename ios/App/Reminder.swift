import SwiftUI
import UserNotifications

/// En påminnelse när den billigaste laddtiden börjar. Den finns bara om man själv trycker på knappen,
/// och skickas av telefonen, utan server eller konto.
@Observable @MainActor
final class Reminder: NSObject, UNUserNotificationCenterDelegate {
    private(set) var date: Date?
    var denied = false
    @ObservationIgnored private let center = UNUserNotificationCenter.current()
    private static let id = "ladda"

    override init() {
        super.init()
        center.delegate = self
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "paminnelse") { date = Date().floored(to: 3600).addingTimeInterval(6 * 3600); return }
        #endif
        Task {
            let old = await center.pendingNotificationRequests().first { $0.identifier == Self.id }
            date = (old?.content.userInfo["tid"] as? Double).map(Date.init(timeIntervalSince1970:))
        }
    }

    func set(_ run: Run, car: Car) async {
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { denied = true; return }
        let wait = run.start.timeIntervalSinceNow
        guard wait > 0 else { return }
        let c = UNMutableNotificationContent()
        c.title = "Dags att ladda"
        c.body = "Nu börjar den billigaste tiden för \(car.isCustom ? "din bil" : car.name). Laddningen kostar ca \(Fmt.kr(run.cost))."
        c.sound = .default
        c.userInfo = ["tid": run.start.timeIntervalSince1970]
        // Samma id varje gång: en ny påminnelse ersätter den gamla.
        do {
            try await center.add(UNNotificationRequest(identifier: Self.id, content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
            date = run.start
        } catch { date = nil }
    }

    func remove() {
        center.removePendingNotificationRequests(withIdentifiers: [Self.id])
        date = nil
    }

    /// Visas även när appen är framme.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

struct ReminderRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let best: Run
    let car: Car
    let now: Date

    var body: some View {
        @Bindable var reminder = model.reminder
        let set = reminder.date.flatMap { $0 > now ? $0 : nil }
        // Alldeles strax är det ingen idé att bli påmind.
        let useful = best.start.timeIntervalSince(now) > 60
        VStack(alignment: .leading, spacing: 10) {
            if let set {
                HStack {
                    Label("Påminnelse \(at(set))", systemImage: "bell.fill").foregroundStyle(Color.brand)
                    Spacer()
                    Button("Ta bort") { reminder.remove() }.foregroundStyle(.secondary)
                }
            }
            if useful && set == nil {
                Button { remind() } label: {
                    Label("Påminn mig \(at(best.start))", systemImage: "bell.fill").font(.headline).frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).foregroundStyle(Color(.systemBackground))
            } else if useful, let set, abs(set.timeIntervalSince(best.start)) >= 60 {
                Button { remind() } label: { Label("Flytta till kl.\u{a0}\(Day.clock(best.start))", systemImage: "bell") }
            }
        }
        .font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
        .sensoryFeedback(.success, trigger: reminder.date) { _, new in new != nil }
        .alert("Notiser är avstängda", isPresented: $reminder.denied) {
            Button("Öppna inställningar") { if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) } }
            Button("Avbryt", role: .cancel) {}
        } message: { Text("Slå på notiser för Elladda i telefonens inställningar, så kan appen påminna dig.") }
    }
    private func remind() { Task { await model.reminder.set(best, car: car) } }
    private func at(_ d: Date) -> String { Day.word(d, now: now) + " kl.\u{a0}" + Day.clock(d) }
}
