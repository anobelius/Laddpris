import SwiftUI
import UserNotifications

/// En påminnelse när den billigaste laddtiden börjar. Den finns bara om man själv trycker på knappen,
/// och skickas av telefonen, utan server eller konto.
@Observable @MainActor
final class Reminder: NSObject, UNUserNotificationCenterDelegate {
    private(set) var date: Date?
    var denied = false
    @ObservationIgnored private let center = UNUserNotificationCenter.current()
    private static let id = "ladda", doneId = "klar"
    /// När notisen om att laddningen är klar kommer.
    private(set) var done: Date?

    override init() {
        super.init()
        center.delegate = self
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "paminnelse") { date = Date().floored(to: 3600).addingTimeInterval(6 * 3600); return }
        #endif
        Task {
            let all = await center.pendingNotificationRequests()
            func time(_ id: String) -> Date? { (all.first { $0.identifier == id }?.content.userInfo["tid"] as? Double).map(Date.init(timeIntervalSince1970:)) }
            date = time(Self.id); done = time(Self.doneId)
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

    /// "Säg till när den är klar". Också bara på eget tryck.
    func setDone(_ s: ChargeSession) async {
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { denied = true; return }
        let wait = s.end.timeIntervalSinceNow
        guard wait > 0 else { return }
        let c = UNMutableNotificationContent()
        c.title = "Laddningen bör vara klar"
        c.body = "Stämmer \(Fmt.num(s.energy))\u{a0}kWh? Öppna Elladda och kontrollera, så blir din statistik säkrare."
        c.sound = .default
        c.userInfo = ["tid": s.end.timeIntervalSince1970]
        do {
            try await center.add(UNNotificationRequest(identifier: Self.doneId, content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
            done = s.end
        } catch { done = nil }
    }
    func removeDone() {
        center.removePendingNotificationRequests(withIdentifiers: [Self.doneId])
        done = nil
    }

    /// Visas även när appen är framme.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

struct ReminderRow: View {
    @Environment(AppModel.self) private var model
    let best: Run
    let car: Car
    let now: Date

    var body: some View {
        let reminder = model.reminder
        let set = reminder.date.flatMap { $0 > now ? $0 : nil }
        // Alldeles strax är det ingen idé att bli påmind.
        let useful = best.start.timeIntervalSince(now) > 60
        VStack(alignment: .leading, spacing: 10) {
            if let set {
                HStack {
                    Label("Påminnelse \(at(set))", systemImage: "bell.fill").foregroundStyle(.white)
                    Spacer()
                    Button("Ta bort") { reminder.remove() }.foregroundStyle(Color.djupLjus).frame(minHeight: 44)
                }
            }
            if useful && set == nil {
                Button { remind() } label: {
                    Label("Påminn mig \(at(best.start))", systemImage: "bell.fill")
                }
                .buttonStyle(MainButton(deep: true))
            } else if useful, let set, abs(set.timeIntervalSince(best.start)) >= 60 {
                Button { remind() } label: { Label("Flytta till kl.\u{a0}\(Day.clock(best.start))", systemImage: "bell").foregroundStyle(Color.djupLjus) }
            }
        }
        .font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
        .sensoryFeedback(.success, trigger: reminder.date) { _, new in new != nil }
        .modifier(DeniedAlert())
    }
    private func remind() { Task { await model.reminder.set(best, car: car) } }
    private func at(_ d: Date) -> String { Day.word(d, now: now) + " kl.\u{a0}" + Day.clock(d) }
}

/// Notisen när laddningen är klar, för den som vill ha den.
struct DoneReminder: View {
    @Environment(AppModel.self) private var model
    let session: ChargeSession
    let now: Date
    var body: some View {
        let on = model.reminder.done.map { abs($0.timeIntervalSince(session.end)) < 60 } == true
        if on {
            HStack {
                Label("Du får en notis när den är klar", systemImage: "bell.fill").foregroundStyle(.white)
                Spacer()
                Button("Ta bort") { model.reminder.removeDone() }.buttonStyle(.borderless).foregroundStyle(Color.djupLjus).frame(minHeight: 44)
            }
            .font(.subheadline.weight(.semibold))
        } else if session.end.timeIntervalSince(now) > 60 {
            Button { Task { await model.reminder.setDone(session) } } label: { Label("Säg till när den är klar", systemImage: "bell.fill") }.buttonStyle(MainButton(deep: true))
        }
    }
}

struct DeniedAlert: ViewModifier {
    /// Ett eget värde på andra flikar än Ladda, så att varningen bara visas där man är.
    var shown: Binding<Bool>?
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    func body(content: Content) -> some View {
        @Bindable var reminder = model.reminder
        content.alert("Notiser är avstängda", isPresented: shown ?? $reminder.denied) {
            Button("Öppna inställningar") { if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) } }
            Button("Avbryt", role: .cancel) {}
        } message: { Text("Slå på notiser för Elladda i telefonens inställningar, så kan appen säga till.") }
    }
}
