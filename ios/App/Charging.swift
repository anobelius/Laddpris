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
    func remove(_ r: ChargeRecord) {
        if log.session?.id == r.id { log.session = nil } // annars läggs den till igen
        log.records.removeAll { $0.id == r.id }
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
            guard let r = s.record(slots) else { continue }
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
        log.records = (1...6).map { i in
            let t = Day.start(now).addingTimeInterval(Double(-i) * 4 * 86400 + 3600)
            return ChargeRecord(id: UUID(), car: car.name, start: t, end: t.addingTimeInterval(c.hours * 3600), energy: c.energy, cost: 38 + Double(i), saved: i == 4 ? -3.2 : 21 + Double(i) * 1.7)
        }.filter { Day.year($0.start) == Day.year(now) }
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
                Button { go(nil) } label: { label("Jag laddar nu") }.buttonStyle(.borderedProminent).foregroundStyle(Color(.systemBackground))
            } else {
                Button { ask = true } label: { label("Följ laddningen") }.buttonStyle(QuietButton())
            }
        }
        .buttonBorderShape(.capsule).font(.headline)
        .sensoryFeedback(.success, trigger: model.charging.session?.id) { _, new in new != nil }
        .confirmationDialog("När laddar bilen?", isPresented: $ask, titleVisibility: .visible) {
            Button("Nu") { go(nil) }
            if let later { Button(Fmt.run(later, now: now).prefix(1).uppercased() + Fmt.run(later, now: now).dropFirst()) { go(later.start) } }
            Button("Avbryt", role: .cancel) {}
        } message: { Text("Du startar laddningen i bilen eller laddboxen. Appen räknar ut hur långt den har kommit.") }
    }
    private func label(_ text: String) -> some View { Label(text, systemImage: "bolt.fill").frame(maxWidth: .infinity, minHeight: 30) }
    private func go(_ start: Date?) {
        let s = model.settings, now = Date()
        guard let area = s.area else { return }
        let flat = s.contract == .hour ? nil : s.contractPrice(model.month, prices: prices, now: now)
        if s.contract != .hour, flat == nil { return }
        if let new = ChargeSession(charge: charge, settings: s, area: area, start: start ?? now, slots: prices.slots, flat: flat) {
            withAnimation(.snappy) { model.charging.start(new, now: now) }
        }
    }
}

/// Knappen som inte är viktigast: samma ljusa grå som plusknappen, med svart text.
private struct QuietButton: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.headline).foregroundStyle(Color.brand).padding(.vertical, 7).padding(.horizontal, 12)
            .background(Color(.tertiarySystemFill), in: .capsule).contentShape(.capsule).opacity(c.isPressed ? 0.6 : 1)
    }
}

/// Laddningen som pågår: batteriet fylls och kostnaden räknas upp medan man tittar.
struct ChargingCard: View {
    @Environment(AppModel.self) private var model
    let session: ChargeSession
    @State private var ask = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in card(t.date) }
            .confirmationDialog("Avsluta laddningen?", isPresented: $ask, titleVisibility: .visible) {
                Button("Avsluta och spara") { withAnimation(.snappy) { model.charging.stop(keep: true) } }
                Button("Ta bort laddningen", role: .destructive) { withAnimation(.snappy) { model.charging.stop(keep: false) } }
                Button("Avbryt", role: .cancel) {}
            } message: { Text("Det här avslutar bara uträkningen i appen. Bilen fortsätter att ladda tills du själv stoppar den.") }
    }

    private func card(_ now: Date) -> some View {
        let s = session, waiting = now < s.start, done = now >= s.end
        return Card {
            HStack(spacing: 8) {
                Image(systemName: done ? "checkmark.circle.fill" : waiting ? "clock.fill" : "bolt.fill").foregroundStyle(Color.cheapText)
                    .symbolEffect(.pulse, isActive: !waiting && !done).accessibilityHidden(true)
                Text(done ? "Laddningen bör vara klar" : waiting ? "Börjar \(Day.word(s.start, now: now)) kl.\u{a0}\(Day.clock(s.start))" : "Laddar").font(.title3.weight(.semibold))
            }
            FillingBattery(from: s.from, level: s.level(now), to: s.to)
            VStack(alignment: .leading, spacing: 2) {
                let cost = waiting || done ? s.cost : s.cost(now)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(Fmt.kr(cost).replacingOccurrences(of: "\u{a0}kr", with: "")).font(.system(size: 66, weight: .bold, design: .rounded)).monospacedDigit()
                        .contentTransition(.numericText(value: cost)).animation(.snappy, value: Int(cost * 100))
                    Text("kr").font(.system(size: 30, weight: .semibold, design: .rounded)).foregroundStyle(.secondary)
                }
                .minimumScaleFactor(0.5).lineLimit(1).accessibilityElement(children: .combine)
                Text(waiting || done ? "Beräknat för hela laddningen" : "hittills, av ca \(Fmt.kr(s.cost))").font(.subheadline).foregroundStyle(.secondary)
            }
            if !done {
                Rows(rows: [("Klar", Fmt.until(s.end, from: s.start, now: now).replacingOccurrences(of: "kl. ", with: "")),
                            (waiting ? "Laddtid" : "Kvar", Fmt.duration((waiting ? s.end.timeIntervalSince(s.start) : s.end.timeIntervalSince(now)) / 3600))])
            }
            Text("Räknat från dina val. Appen är inte kopplad till bilen.\(s.complete ? "" : " Morgondagens elpriser saknas, så slutet är en uppskattning.")\(!done && s.end.timeIntervalSince(now) > 8 * 3600 ? " På låsskärmen syns laddningen i högst 8 timmar." : "")")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Button { if done { withAnimation(.snappy) { model.charging.dismiss() } } else { ask = true } } label: {
                Text(done ? "Okej" : "Avsluta").frame(maxWidth: .infinity, minHeight: 30)
            }
            .buttonStyle(QuietButton())
        }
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
                    Color(.tertiarySystemFill)
                    Color.cheap.opacity(0.22).frame(width: w * to)
                    Color.cheap.frame(width: w * level)
                    Color(.systemGray3).frame(width: w * from)
                }
                .clipShape(.rect(cornerRadius: 18, style: .continuous))
                .overlay(alignment: level >= 45 ? .leading : .trailing) {
                    Text("\(Int(level)) %").font(.system(size: 26, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle(level >= 45 ? Color.black : .primary)
                        .frame(width: level >= 45 ? w * level : nil, alignment: .trailing).padding(.trailing, level >= 45 ? 0 : 14).offset(x: level >= 45 ? -12 : 0)
                }
            }
            UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4).fill(Color(.systemGray4)).frame(width: 5, height: 22)
        }
        .frame(height: 68)
        .animation(.linear(duration: 1), value: level)
        .accessibilityElement(children: .ignore).accessibilityLabel("Batteri").accessibilityValue("ca \(Int(level)) %, laddar till \(Int(to)) %")
    }
}

/// "Du har sparat 212 kr i år". Visas när minst en laddning är klar.
struct SavedCard: View {
    @Environment(AppModel.self) private var model
    let now: Date
    @State private var open = false

    var body: some View {
        let list = model.charging.log.year(now), saved = ChargeLog.saved(list)
        if !list.isEmpty {
            Button { open = true } label: {
                Card {
                    HStack {
                        Text(saved >= 0.5 ? "Du har sparat" : "Dina laddningar i år").font(.headline)
                        Spacer()
                        Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(Fmt.num(saved >= 0.5 ? saved : list.map(\.cost).reduce(0, +), 0))\u{a0}kr").font(.system(size: 42, weight: .bold, design: .rounded)).monospacedDigit()
                            .foregroundStyle(saved >= 0.5 ? Color.cheapText : .primary).lineLimit(1).minimumScaleFactor(0.6)
                        Text((saved >= 0.5 ? "i år på " : "för ") + "\(list.count) \(list.count == 1 ? "laddning" : "laddningar")").font(.subheadline).foregroundStyle(.secondary)
                    }
                    if saved >= 0.5 { Text("Jämfört med att börja ladda kl.\u{a0}17. Beräknat.").font(.caption).foregroundStyle(.secondary) }
                }
            }
            .buttonStyle(.plain).accessibilityHint("Visar dina laddningar")
            .sheet(isPresented: $open) { ChargeList() }
        }
    }
}

private struct ChargeList: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let list = model.charging.log.records.sorted { $0.start > $1.start }
        NavigationStack {
            List {
                Section {
                    ForEach(list) { r in
                        HStack(alignment: .firstTextBaseline) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.start.formatted(Date.FormatStyle(locale: Locale(identifier: "sv_SE"), timeZone: Day.calendar.timeZone).day().month(.wide).year()))
                                Text("\(r.car) · \(Fmt.num(r.energy)) kWh").font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(Fmt.kr(r.cost)).font(.system(.body, design: .rounded).bold())
                                if let s = r.saved { Text(s >= 0 ? "\(Fmt.kr(s)) sparat" : "\(Fmt.kr(-s)) dyrare").font(.caption).foregroundStyle(s >= 0 ? Color.cheapText : .dearText) }
                            }
                            .monospacedDigit()
                        }
                        .accessibilityElement(children: .combine)
                    }
                    .onDelete { i in i.map { list[$0] }.forEach(model.charging.remove) }
                } footer: { Text("Beloppen är beräknade. Besparingen jämförs med samma laddning från kl.\u{a0}17, utan effektavgift. Laddningarna sparas bara i din telefon. Svep åt vänster för att ta bort en.") }
            }
            .overlay { if list.isEmpty { ContentUnavailableView("Inga laddningar", systemImage: "bolt") } }
            .navigationTitle("Dina laddningar").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
    }
}
