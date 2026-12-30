import SwiftUI

private let swedish = Locale(identifier: "sv_SE")
private func monthTitle(_ d: Date) -> String {
    d.formatted(Date.FormatStyle(locale: swedish, timeZone: Day.calendar.timeZone).month(.wide).year()).capitalizedFirst
}
private func dayTitle(_ d: Date) -> String {
    d.formatted(Date.FormatStyle(locale: swedish, timeZone: Day.calendar.timeZone).day().month(.wide))
}
private func charges(_ n: Int) -> String { "\(n) \(n == 1 ? "laddning" : "laddningar")" }
/// "148 kr" i de stora siffrorna: summan av flera beräkningar visas utan ören.
private func whole(_ kr: Double) -> String { Fmt.num(kr, 0) + "\u{a0}kr" }

/// Månadens laddningar på fliken Ladda. Öppnar statistiken.
struct StatsCard: View {
    @Environment(AppModel.self) private var model
    let now: Date
    let open: () -> Void

    var body: some View {
        let log = model.charging.log
        let month = ChargeStats(log.records.filter { ChargeStats.month($0.start) == ChargeStats.month(now) })
        Button(action: open) {
            Card(vertical: 18) {
                HStack {
                    CardTitle("Din statistik")
                    Spacer()
                    Image(systemName: "chevron.right").font(.subheadline.weight(.bold)).foregroundStyle(Color.brand).accessibilityHidden(true)
                }
                if month.count > 0 { summary(month) }
                else { Text(log.records.isEmpty ? "Följ en laddning eller lägg till en själv, så ser du vad du har laddat för." : "Inga laddningar i \(monthTitle(now).lowercased()) än.").note() }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).multilineTextAlignment(.leading).accessibilityElement(children: .combine).accessibilityAddTraits(.isButton)
    }
    @ViewBuilder private func summary(_ x: ChargeStats) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(whole(x.cost)).rubrik(34, .largeTitle).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(0.6)
            Text("i \(monthTitle(now).lowercased().prefix { $0 != " " }), \(charges(x.count))").font(.subheadline).foregroundStyle(Color.muted)
        }
        if let v = x.saved, v > 0, let about = ChargeStats.about(v) { Text("Du har sparat \(about) jämfört med kl.\u{a0}17.").font(.subheadline.weight(.medium)).foregroundStyle(Color.brandDark) }
    }
}

/// Vad man har laddat för, månad för månad. Allt finns bara i telefonen.
struct StatsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// nil = de senaste tolv månaderna.
    @State private var month: Date? = ChargeStats.month(.now)
    @State private var editing: Draft?

    var body: some View {
        let now = Date(), months = ChargeStats.months(model.charging.log.records, now: now)
        let first = months[0].id
        let list = model.charging.log.records.filter { r in month.map { ChargeStats.month(r.start) == $0 } ?? (r.start >= first) }.sorted { $0.start > $1.start }
        let x = ChargeStats(list)
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    Segments(label: "Period", items: [(true, month.map(monthTitle) ?? monthTitle(now)), (false, "12 månader")],
                             value: Binding { month != nil } set: { month = $0 ? month ?? ChargeStats.month(now) : nil }).panel(17)
                    total(x)
                    if months.contains(where: { $0.stats.count > 0 }) { bars(months) }
                    rows(list, now: now)
                    petrol(x)
                    Text("Kostnaden är räknad på elpriset under laddningen och dina avgifter, utan effektavgift. Appen är inte kopplad till bilen eller laddboxen. Laddningarna sparas bara i din telefon.")
                        .note().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
            }
            .background(Color.bg)
            .navigationTitle("Din statistik").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { dismiss() } } }
        }
        .tint(.brand)
        .sheet(item: $editing) { ChargeEditor(draft: $0) }
        #if DEBUG
        .onAppear {
            let show = UserDefaults.standard.string(forKey: "visa")
            if show == "statistik-ar" { month = nil }
            if show == "statistik-ny" { editing = draft(now) }
        }
        #endif
    }

    private func total(_ x: ChargeStats) -> some View {
        Deep {
            VStack(alignment: .leading, spacing: 2) {
                Text("Du har laddat för").font(.subheadline).foregroundStyle(Color.djupSvag)
                Text(whole(x.cost)).rubrik(54, .largeTitle).lineLimit(1).minimumScaleFactor(0.5).contentTransition(.numericText(value: x.cost))
                Text(x.count == 0 ? "Inga laddningar än" : "\(charges(x.count)) · \(Fmt.num(x.energy, 0))\u{a0}kWh · \(Fmt.ore(x.ore ?? 0))/kWh").font(.subheadline).foregroundStyle(Color.djupSvag)
            }
            .accessibilityElement(children: .combine)
            if let v = x.saved { saved(v) }
        }
        .foregroundStyle(.white).animation(.snappy(duration: 0.25), value: x)
    }
    private func saved(_ v: Double) -> some View {
        let about = ChargeStats.about(v)
        return VStack(alignment: .leading, spacing: 10) {
            Rectangle().fill(Color.djupLinje).frame(height: 1)
            VStack(alignment: .leading, spacing: 2) {
                Text(about.map { v > 0 ? "Du har sparat \($0)" : "Det blev \($0) dyrare" } ?? "Ungefär samma kostnad som kl.\u{a0}17")
                    .rubrik(20, .headline).foregroundStyle(v > 0 ? Color.djupLjus : .white)
                Text("Uppskattat, jämfört med att börja ladda kl.\u{a0}17.").font(.footnote).foregroundStyle(Color.djupSvag)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private func bars(_ months: [ChargeStats.Month]) -> some View {
        Card {
            CardTitle("Månad för månad")
            CostBars(months: months, selected: month) { m in withAnimation(.snappy(duration: 0.25)) { month = m == month ? nil : m } }
                .frame(height: 150)
            Text("Tryck på en månad för att se den.").note()
        }
    }

    private func rows(_ list: [ChargeRecord], now: Date) -> some View {
        Card(vertical: 18, spacing: 0) {
            CardTitle("Laddningar").padding(.bottom, 6)
            if list.isEmpty { Text("Här visas laddningarna som du följer i appen eller lägger till själv.").note().padding(.vertical, 8) }
            // Lat: tolv månader kan bli hundratals rader.
            LazyVStack(spacing: 0) {
                ForEach(list) { r in
                    if r.id != list.first?.id { Divider().overlay(Color.line) }
                    Button { edit(r) } label: { ChargeRow(record: r) }.buttonStyle(.plain).accessibilityHint("Ändra eller ta bort")
                }
            }
            if model.car != nil, model.settings.area != nil {
                Button { editing = draft(now) } label: { Label("Lägg till en laddning", systemImage: "plus") }.buttonStyle(QuietButton()).padding(.top, 12)
            }
            if !model.charging.log.pending.isEmpty { Text("\(charges(model.charging.log.pending.count).capitalizedFirst) väntar på elpriser och visas när de har kommit.").note().padding(.top, 10) }
        }
    }

    @ViewBuilder private func petrol(_ x: ChargeStats) -> some View {
        if let mil = x.mil, let fuel = x.petrol(model.settings) {
            let most = max(1, fuel, x.cost), less = fuel - x.cost
            Card {
                CardTitle("Mot en bensinbil")
                VStack(spacing: 0) {
                    CompareRow(title: "Din el", value: whole(x.cost), text: "Räcker till ungefär \(Fmt.num(mil, 0)) mil", part: x.cost / most, best: less > 0)
                    Divider().overlay(Color.line)
                    CompareRow(title: "Bensin", value: ChargeStats.about(fuel) ?? whole(fuel), text: "Samma sträcka · \(Fmt.num(model.settings.petrolUse, 2)) l/mil · \(Fmt.kr(model.settings.petrol))/l", part: fuel / most, best: less < 0)
                }
                .padding(.vertical, -4)
                Text("Uppskattat från bilens förbrukning. Du ändrar bensinpriset under Vad kostar en mil? på Ladda.").note()
            }
        }
    }

    private func edit(_ r: ChargeRecord) {
        let terms = r.terms ?? model.car.flatMap { ChargeTerms(model.settings, car: $0, at: r.start, month: model.month, prices: model.prices) }
        guard let terms else { return }
        editing = Draft(entry: ChargeEntry(id: r.id, car: r.car, start: r.start, end: r.end, energy: r.energy, terms: terms, checked: r.checked == true), kind: .edit)
    }
    /// Förslaget för en ny laddning: den senaste natten med dina val.
    private func draft(_ now: Date) -> Draft? {
        guard let car = model.car else { return nil }
        let c = Charge(car: car, settings: model.settings, now: now)
        let end = now.floored(to: 900), start = end.addingTimeInterval(-max(900, (c.hours * 4).rounded(.up) * 900))
        guard let terms = ChargeTerms(model.settings, car: car, at: start, month: model.month, prices: model.prices) else { return nil }
        return Draft(entry: ChargeEntry(car: car.isCustom ? "Din bil" : car.name, start: start, end: end, energy: (c.energy * 10).rounded() / 10, terms: terms, checked: true), kind: .new)
    }
}

private struct ChargeRow: View {
    let record: ChargeRecord
    var body: some View {
        let r = record, ok = r.checked == true
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text("\(dayTitle(r.start)), \(Day.clock(r.start))–\(Day.clock(r.end))").font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                Text("\(r.car) · \(Fmt.num(r.energy))\u{a0}kWh").font(.caption).foregroundStyle(Color.muted)
                Label(ok ? "Kontrollerad" : "Beräknad", systemImage: ok ? "checkmark.circle.fill" : "function").font(.caption.weight(.medium)).foregroundStyle(ok ? Color.brand : .muted)
            }
            Spacer(minLength: 4)
            Text(Fmt.kr(r.cost)).rubrik(18, .headline).foregroundStyle(Color.ink).lineLimit(1).fixedSize()
            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Color.muted).accessibilityHidden(true)
        }
        .padding(.vertical, 12).contentShape(.rect).accessibilityElement(children: .combine)
    }
}

/// Kostnaden per månad. Den valda månaden är markerad.
private struct CostBars: View {
    let months: [ChargeStats.Month]
    let selected: Date?
    let pick: (Date) -> Void
    var body: some View {
        let most = max(1, months.map(\.stats.cost).max() ?? 1)
        HStack(alignment: .bottom, spacing: 4) {
            ForEach(months) { m in
                let on = m.id == selected, empty = m.stats.count == 0
                Button { pick(m.id) } label: {
                    VStack(spacing: 6) {
                        Spacer(minLength: 0)
                        GeometryReader { g in
                            VStack(spacing: 0) {
                                Spacer(minLength: 0)
                                RoundedRectangle(cornerRadius: 4, style: .continuous).fill(on ? Color.brand : .track).frame(height: empty ? 3 : max(6, g.size.height * m.stats.cost / most))
                            }
                        }
                        Text(String(m.id.formatted(Date.FormatStyle(locale: swedish, timeZone: Day.calendar.timeZone).month(.abbreviated)).prefix(1)).uppercased())
                            .font(.system(size: 12, weight: on ? .bold : .regular)).foregroundStyle(on ? Color.brandDark : .muted)
                    }
                    .frame(maxWidth: .infinity).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(monthTitle(m.id)), \(whole(m.stats.cost)), \(charges(m.stats.count))").accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: selected)
    }
}

/// En laddning som ska kontrolleras, ändras eller läggas till.
struct Draft: Identifiable {
    enum Kind { case new, edit, check }
    var entry: ChargeEntry
    let kind: Kind
    var id: UUID { entry.id }
}

/// Rättar tiden och antalet kWh. Kostnaden räknas om direkt med elpriserna för just den tiden.
struct ChargeEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @FocusState private var field: String?
    @State private var entry: ChargeEntry
    @State private var result: ChargeRecord?
    @State private var failed = false
    @State private var attempt = 0
    @State private var slots: [Date: [Slot]] = [:]
    @State private var ask = false
    /// Man tryckte på Spara medan talet skrevs: spara när kostnaden är räknad.
    @State private var saving = false
    private let kind: Draft.Kind

    init(draft: Draft) { _entry = State(initialValue: draft.entry); kind = draft.kind }
    private struct Trigger: Equatable { let entry: ChargeEntry; let attempt: Int }

    var body: some View {
        let now = Date(), problem = entry.problem(now: now)
        NavigationStack {
            Form {
                Section {
                    NumberRow(title: "Laddat", unit: "kWh", hint: "0", limit: 0.1...300, value: Binding { entry.energy } set: { entry.energy = $0 ?? 0 }, editing: $field)
                } footer: { Text("Siffran finns i laddboxens eller bilens app. Laddboxens är bäst, eftersom den oftast räknar med förlusterna på vägen till batteriet.").foregroundStyle(Color.muted) }
                .listRowBackground(Color.card)
                Section {
                    DatePicker("Började", selection: $entry.start, in: ...now)
                    DatePicker("Slutade", selection: $entry.end, in: ...now)
                } footer: { Text("Ange när bilen laddade, inte hur länge kabeln satt i.").foregroundStyle(Color.muted) }
                .listRowBackground(Color.card)
                Section { cost(problem) }.listRowBackground(Color.card)
                if kind == .edit {
                    Section { Button("Ta bort laddningen", role: .destructive) { ask = true }.frame(maxWidth: .infinity) }.listRowBackground(Color.card)
                }
            }
            .environment(\.timeZone, Day.calendar.timeZone).environment(\.locale, swedish)
            .scrollContentBackground(.hidden).background(Color.bg)
            .navigationTitle(kind == .new ? "Lägg till en laddning" : "Ändra laddningen").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Spara") { save() }.disabled(field == nil && (result == nil || problem != nil)) }
                ToolbarItemGroup(placement: .keyboard) { if field != nil { Spacer(); Button("Klar") { field = nil } } }
            }
            .confirmationDialog("Ta bort laddningen?", isPresented: $ask, titleVisibility: .visible) {
                Button("Ta bort", role: .destructive) { model.charging.remove(entry.id); dismiss() }
                Button("Avbryt", role: .cancel) {}
            }
        }
        .tint(.brand)
        .task(id: Trigger(entry: entry, attempt: attempt)) { await count() }
    }

    @ViewBuilder private func cost(_ problem: String?) -> some View {
        if let problem { Text(problem).font(.subheadline).foregroundStyle(Color.dearText) }
        else if failed {
            VStack(alignment: .leading, spacing: 6) {
                Text("Elpriserna för den tiden kunde inte hämtas.").font(.subheadline)
                Button("Försök igen") { attempt += 1 }.buttonStyle(TextButton())
            }
        } else {
            HStack {
                Text("Kostnad")
                Spacer()
                if let result { Text(Fmt.kr(result.cost)).rubrik(20, .headline).contentTransition(.numericText(value: result.cost)) } else { ProgressView() }
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func count() async {
        result = nil; failed = false
        defer { if !Task.isCancelled { saving = false } }
        guard entry.problem(now: .now) == nil else { return }
        // Vänta tills man har ställt in klart, så att inte varje steg hämtar priser.
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        var e = entry
        // En ny laddning räknas med avgifterna och månadspriset som gällde då.
        if kind == .new, let car = model.car, let t = ChargeTerms(model.settings, car: car, at: e.start, month: model.month, prices: model.prices) { e.terms = t }
        var all: [Slot] = []
        for d in e.days {
            if let have = slots[d] { all += have; continue }
            guard let got = try? await PriceService.day(e.terms.area, d), !got.isEmpty else { if !Task.isCancelled { failed = true }; return }
            slots[d] = got; all += got
        }
        guard !Task.isCancelled else { return }
        e.checked = true
        result = e.record(all)
        failed = result == nil
        if saving { save() }
    }
    private func save() {
        // Talet som man skriver räknas in först när fältet lämnas.
        if field != nil { field = nil; saving = true; attempt += 1; return }
        guard let result, entry.problem(now: .now) == nil else { return }
        withAnimation(.snappy) { model.charging.save(result) }
        dismiss()
    }
}
