import ActivityKit
import SwiftUI

/// Laddningen som pågår och listan över tidigare. Allt sparas bara i telefonen.
@Observable @MainActor
final class Charging {
    private(set) var log = ChargeLog.load() { didSet { if !demo, log != oldValue { log.save() } } }
    private var demo = false
    @ObservationIgnored private var settling = false

    var session: ChargeSession? { log.session }

    func start(_ s: ChargeSession, now: Date = .now) {
        log.session = s
        Task { await end(); show(s, now: now) }
    }

    /// Avslutar i förtid. En laddning som inte har kommit igång sparas inte.
    func stop(keep: Bool, now: Date = .now) {
        if let s = log.session, keep, now.timeIntervalSince(s.start) > 60 { finish(s.stopped(at: now)) }
        log.session = nil
        Task { await end(); await settle() }
    }
    func dismiss(now: Date = .now) {
        if let s = log.session, now >= s.end { finish(s) }
        log.session = nil
        Task { await end(); await settle() }
    }
    /// Man har sagt att antalet kWh stämmer. Laddningen kan redan ligga i listan.
    func confirm() {
        guard var s = log.session else { return }
        s.checked = true
        log.session = s
        if let i = log.records.firstIndex(where: { $0.id == s.id }) { log.records[i].checked = true }
        if let i = log.pending.firstIndex(where: { $0.id == s.id }) { log.pending[i].checked = true }
        dismiss()
    }
    /// Sparar en laddning som man har lagt till eller rättat. Den ersätter den som fanns.
    func save(_ r: ChargeRecord) {
        remove(r.id)
        log.records.append(r)
    }
    func remove(_ id: UUID) {
        if log.session?.id == id { log.session = nil; Task { await end() } } // annars läggs den till igen
        log.records.removeAll { $0.id == id }
        log.pending.removeAll { $0.id == id }
    }

    /// Körs när appen är framme och priserna har hämtats.
    func tick(_ prices: Prices?, now: Date = .now) async {
        if var s = log.session, !demo {
            if let prices, prices.area == s.area, !s.complete {
                s.update(prices.slots)
                if s != log.session {
                    log.session = s
                    for a in Activity<ChargeAttributes>.activities { await a.update(ActivityContent(state: .init(cost: s.cost), staleDate: s.end)) }
                }
            }
            if now >= s.end {
                finish(s)
                // Rutan om att bilen är klar behöver inte ligga kvar till nästa dag.
                if now.timeIntervalSince(s.end) > 12 * 3600 { dismiss() }
            }
        }
        await settle()
    }

    private func finish(_ s: ChargeSession) {
        guard !log.records.contains(where: { $0.id == s.id }), !log.pending.contains(where: { $0.id == s.id }) else { return }
        log.pending.append(s)
    }

    /// Räknar ut vad laddningen kostade och sparade med de riktiga priserna. Saknas de försöker vi igen nästa gång.
    private func settle() async {
        guard !settling, !demo else { return }
        settling = true
        defer { settling = false }
        for s in log.pending {
            var slots: [Slot] = []
            if s.flat == nil { for d in s.days { slots += (try? await PriceService.day(s.area, d)) ?? [] } }
            // Laddningen kan ha rättats eller tagits bort medan priserna hämtades.
            guard let s = log.pending.first(where: { $0.id == s.id }), let r = s.record(slots) else { continue }
            log.pending.removeAll { $0.id == s.id }
            log.records.append(r)
        }
    }

    private func show(_ s: ChargeSession, now: Date) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled, s.end > now else { return }
        let a = ChargeAttributes(car: s.car, start: s.start, end: s.end, from: s.from, to: s.to, later: s.start.timeIntervalSince(now) > 60)
        _ = try? Activity.request(attributes: a, content: ActivityContent(state: .init(cost: s.cost), staleDate: s.end))
    }
    private func end() async {
        for a in Activity<ChargeAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
    }

    #if DEBUG
    /// Skärmbilderna: -laddar 1 pågår, 2 är klar, 3 har bara listan.
    func sample(_ kind: Int, car: Car, settings: Settings) {
        demo = true
        let now = Date(), c = Charge(car: car, settings: settings, now: now)
        log = ChargeLog()
        let terms = ChargeTerms(area: .SE3, fees: 80, extra: nil, flat: nil, perMil: c.gridPerMil)
        let kr = [68.0, 64, 71, 59, 75, 62, 88, 92, 70, 58, 49, 41, 38, 44, 52, 57, 66, 73, 61, 80]
        log.records = kr.indices.compactMap { i in
            let t = Day.start(now).addingTimeInterval(Double(-1 - i * 4 - i * i) * 86400 + 3600)
            return ChargeRecord(id: UUID(), car: car.name, start: t, end: t.addingTimeInterval(c.hours * 3600), energy: c.energy, cost: kr[i], saved: i == 3 ? -3.2 : 14 + kr[i] / 6, terms: terms, checked: i % 3 != 1)
        }
        if kind < 3, let s = ChargeSession(charge: c, settings: settings, area: .SE3, start: now.addingTimeInterval(-c.hours * 3600 * (kind == 1 ? 0.55 : 1.1)), slots: [], flat: 1.62) {
            log.session = s
            if kind == 1 { Task { await end(); show(s, now: now) } }
        }
    }
    #endif
}

/// "Jag laddar nu". Är det billigast senare frågar appen vilken tid som gäller.
struct StartRow: View {
    @Environment(AppModel.self) private var model
    let charge: Charge
    let prices: Prices
    let best: Run?
    let now: Date
    @State private var ask = false

    var body: some View {
        let later = best.flatMap { $0.start.timeIntervalSince(now) > 60 ? $0 : nil }
        Group {
            if later == nil {
                Button { go(nil) } label: { label("Jag laddar nu") }.buttonStyle(MainButton(deep: true))
            } else {
                Button { ask = true } label: { label("Följ laddningen") }.buttonStyle(QuietButton(deep: true))
            }
        }
        .sensoryFeedback(.success, trigger: model.charging.session?.id) { _, new in new != nil }
        .confirmationDialog("När laddar bilen?", isPresented: $ask, titleVisibility: .visible) {
            Button("Nu") { go(nil) }
            if let later { Button(Fmt.run(later, now: now).prefix(1).uppercased() + Fmt.run(later, now: now).dropFirst()) { go(later.start) } }
            Button("Avbryt", role: .cancel) {}
        } message: { Text("Du startar laddningen i bilen eller laddboxen. Appen räknar ut hur långt den har kommit.") }
    }
    private func label(_ text: String) -> some View { Label(text, systemImage: "bolt.fill") }
    private func go(_ start: Date?) {
        let s = model.settings, now = Date()
        guard let area = s.area else { return }
        let flat = s.contract == .hour ? nil : s.contractPrice(model.month, prices: prices, now: now)
        if s.contract != .hour, flat == nil { return }
        if let new = ChargeSession(charge: charge, settings: s, area: area, start: start ?? now, slots: prices.slots, flat: flat) {
            model.reminder.removeDone()
            withAnimation(.snappy) { model.charging.start(new, now: now) }
        }
    }
}

/// Laddningen som pågår: batteriet fylls och kostnaden räknas upp medan man tittar.
struct ChargingCard: View {
    @Environment(AppModel.self) private var model
    let session: ChargeSession
    @State private var ask = false
    @State private var check: Draft?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in card(t.date) }
            .confirmationDialog("Avsluta laddningen?", isPresented: $ask, titleVisibility: .visible) {
                Button("Avsluta och spara") { model.reminder.removeDone(); withAnimation(.snappy) { model.charging.stop(keep: true) } }
                Button("Ta bort laddningen", role: .destructive) { model.reminder.removeDone(); withAnimation(.snappy) { model.charging.stop(keep: false) } }
                Button("Avbryt", role: .cancel) {}
            } message: { Text("Det här avslutar bara uträkningen i appen. Bilen fortsätter att ladda tills du själv stoppar den.") }
            .sheet(item: $check) { ChargeEditor(draft: $0) }
            .modifier(DeniedAlert())
    }

    private func card(_ now: Date) -> some View {
        let s = session, waiting = now < s.start, done = now >= s.end
        return Deep {
            HStack(spacing: 8) {
                Image(systemName: done ? "checkmark.circle.fill" : waiting ? "clock.fill" : "bolt.fill").foregroundStyle(Color.djupLjus)
                    .symbolEffect(.pulse, isActive: !waiting && !done).accessibilityHidden(true)
                Text(done ? "Laddningen bör vara klar" : waiting ? "Börjar \(Day.word(s.start, now: now)) kl.\u{a0}\(Day.clock(s.start))" : "Laddar").rubrik(20, .headline)
            }
            FillingBattery(from: s.from, level: s.level(now), to: s.to)
            VStack(alignment: .leading, spacing: 2) {
                let cost = waiting || done ? s.cost : s.cost(now)
                BigCost(cost: cost)
                Text(waiting || done ? "Beräknat för hela laddningen" : "hittills, av ca \(Fmt.kr(s.cost))").font(.subheadline).foregroundStyle(Color.djupSvag)
            }
            if !done {
                Rectangle().fill(Color.djupLinje).frame(height: 1)
                HStack {
                    pair("Klar", Fmt.until(s.end, from: s.start, now: now).replacingOccurrences(of: "kl. ", with: ""))
                    pair(waiting ? "Laddtid" : "Kvar", Fmt.duration((waiting ? s.end.timeIntervalSince(s.start) : s.end.timeIntervalSince(now)) / 3600))
                }
            }
            Text("Räknat från dina val. Appen är inte kopplad till bilen.\(s.complete ? "" : " Morgondagens elpriser saknas, så slutet är en uppskattning.")\(!done && s.end.timeIntervalSince(now) > 8 * 3600 ? " På låsskärmen syns laddningen i högst 8 timmar." : "")")
                .font(.footnote).foregroundStyle(Color.djupSvag).fixedSize(horizontal: false, vertical: true)
            if done { review } else {
                DoneReminder(session: s, now: now)
                Button("Avsluta") { ask = true }.buttonStyle(QuietButton(deep: true))
            }
        }
        .foregroundStyle(.white)
    }
    /// Laddboxens siffra gör kostnaden säkrare än uträkningen.
    private var review: some View {
        VStack(alignment: .leading, spacing: 10) {
            Rectangle().fill(Color.djupLinje).frame(height: 1)
            Text("Stämmer \(Fmt.num(session.energy))\u{a0}kWh?").rubrik(20, .headline)
            Text("Jämför med laddboxens eller bilens app, så blir din statistik säkrare.").font(.footnote).foregroundStyle(Color.djupSvag).fixedSize(horizontal: false, vertical: true)
            Button("Ja, det stämmer") { withAnimation(.snappy) { model.charging.confirm() } }.buttonStyle(MainButton(deep: true))
            Button("Ändra") { check = Draft(entry: session.entry, kind: .check) }.buttonStyle(QuietButton(deep: true))
            Button("Vet inte") { withAnimation(.snappy) { model.charging.dismiss() } }
                .font(.subheadline.weight(.semibold)).foregroundStyle(Color.djupLjus).frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
        }
    }
    private func pair(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.footnote).foregroundStyle(Color.djupSvag)
            Text(value).rubrik(20, .headline).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }
}

/// Batteriet medan bilen laddar. Den bleka delen är det som återstår till målet.
private struct FillingBattery: View {
    let from, level, to: Double
    var body: some View {
        HStack(spacing: 3) {
            GeometryReader { geo in
                let w = geo.size.width / 100
                ZStack(alignment: .leading) {
                    Color.djupLinje
                    Color.cheap.opacity(0.35).frame(width: w * to)
                    Color.cheap.frame(width: w * level)
                    Color.djupSvag.frame(width: w * from)
                }
                .clipShape(.rect(cornerRadius: 18, style: .continuous))
                .overlay(alignment: level >= 45 ? .leading : .trailing) {
                    Text("\(Int(level)) %").font(.custom("SchibstedGrotesk-Bold", fixedSize: 24)).tracking(-0.5)
                        .foregroundStyle(level >= 45 ? Color.black : .white)
                        .frame(width: level >= 45 ? w * level : nil, alignment: .trailing).padding(.trailing, level >= 45 ? 0 : 14).offset(x: level >= 45 ? -12 : 0)
                }
            }
            UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4).fill(Color.djupLinje).frame(width: 5, height: 22)
        }
        .frame(height: 60)
        .animation(.linear(duration: 1), value: level)
        .accessibilityElement(children: .ignore).accessibilityLabel("Batteri").accessibilityValue("ca \(Int(level)) %, laddar till \(Int(to)) %")
    }
}
