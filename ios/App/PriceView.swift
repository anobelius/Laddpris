import Charts
import SwiftUI

/// Elpriset i ditt elområde, i dag och i morgon.
struct PriceView: View {
    @Environment(AppModel.self) private var model
    @State private var tomorrow = false
    @State private var selected: Date?
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(spacing: 14) {
                    PageTitle(title: "Elpris", soft: model.settings.area.map { "\($0.rawValue) \($0.city)" } ?? "")
                    if let prices = model.prices {
                        TimelineView(.everyMinute) { t in content(prices, now: t.date) }
                    } else if model.failed { LoadFailed() } else { LoadingAnswer() }
                    // Längst ner: de flesta väljer elområde en enda gång.
                    Card(vertical: 18) {
                        HStack(alignment: .firstTextBaseline) {
                            CardTitle("Elområde")
                            Spacer()
                            Text("just nu").font(.subheadline).foregroundStyle(Color.muted)
                        }
                        TimelineView(.everyMinute) { t in AreaPicker(now: t.date) }
                    }
                    if let file = model.month, let area = model.settings.area { HistoryCard(file: file, area: area) { path = ["historik"] } }
                    Text("Elpriset är med moms, utan nätavgift, skatt och påslag. Elpriser från Elpriset just nu.se.\(model.prices.map { " Hämtat kl.\u{a0}\(Day.clock($0.fetched))." } ?? "")").note()
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            #if DEBUG
            .defaultScrollAnchor(UserDefaults.standard.bool(forKey: "ner") ? .bottom : .top)
            .onAppear { if UserDefaults.standard.string(forKey: "visa") == "historik" { path = ["historik"] } }
            #endif
            .page()
            .navigationTitle("Elpris")
            .navigationDestination(for: String.self) { _ in HistoryView() }
            .refreshable { model.locate(quiet: true); await model.refresh(); await model.loadPriceTab() }
            .task(id: "\(model.tab) \(model.settings.area?.rawValue ?? "") \(model.prices?.fetched.timeIntervalSince1970 ?? 0)") {
                if model.tab == .price { await model.loadPriceTab() }
            }
        }
    }

    @ViewBuilder private func content(_ prices: Prices, now: Date) -> some View {
        let next = tomorrow && prices.hasTomorrow
        let slots = prices.slots(on: next ? Day.adding(1, to: now) : now)
        let pick = selected.flatMap { d in slots.first { $0.start <= d && d < $0.end } }
        VStack(spacing: 14) {
            // Siffran följer fingret när man drar i grafen.
            if let slot = pick ?? prices.slot(at: now) {
                let day = HourPrice.all(prices.slots(on: slot.start))
                // Hela timmens pris, så att ordet stämmer med det markerade i grafen.
                let level = PriceLevel(day.last { $0.id <= slot.start }?.ore ?? slot.ore, in: day)
                Deep {
                    VStack(alignment: .leading, spacing: 0) {
                        HStack {
                            Text(pick == nil ? "Just nu, \(Day.clock(slot.start))–\(Day.clock(slot.end))" : slot.title(now: now)).font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag).monospacedDigit()
                            Spacer()
                            Text(level.name).font(.subheadline.weight(.semibold)).foregroundStyle(level.onDeep)
                        }
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(Fmt.num(slot.ore, 0)).rubrik(58, .largeTitle).foregroundStyle(.white)
                            Text("öre/kWh").rubrik(20, .headline, bold: false).foregroundStyle(Color.djupSvag)
                        }
                        .lineLimit(1).minimumScaleFactor(0.6)
                    }
                    .accessibilityElement(children: .combine)
                    if let text = Outlook.text(prices, now: now, hourly: model.settings.contract == .hour) {
                        Text(text).rubrik(17, .headline, bold: false).foregroundStyle(Color.djupMork).fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 13)
                            .background(Color.djupLjus, in: .rect(cornerRadius: 14, style: .continuous))
                    }
                }
            }
            Card {
                Segments(label: "Dag", items: [(false, "Idag"), (true, "Imorgon")], value: $tomorrow)
                if tomorrow && !prices.hasTomorrow {
                    VStack(spacing: 6) {
                        Image(systemName: "clock").font(.title).foregroundStyle(Color.brand).accessibilityHidden(true)
                        Text("Inte klart än").rubrik(20, .headline).foregroundStyle(Color.ink)
                        Text("Morgondagens priser kommer vanligtvis runt kl. 13. Appen hämtar dem av sig själv.").font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity, minHeight: 220)
                } else {
                    PriceChart(slots: slots, now: now, levels: true, selected: $selected).frame(height: 220)
                    if let low = slots.min(by: { $0.spot < $1.spot }), let high = slots.max(by: { $0.spot < $1.spot }) {
                        HStack(alignment: .top, spacing: 0) {
                            Stat(title: "Lägst", value: Fmt.num(low.ore, 0), unit: "öre", detail: "kl. " + Day.clock(low.start), color: .cheapText)
                            Stat(title: "Snitt", value: Fmt.num(slots.map(\.ore).reduce(0, +) / Double(slots.count), 0), unit: "öre", detail: "hela dygnet")
                            Stat(title: "Högst", value: Fmt.num(high.ore, 0), unit: "öre", detail: "kl. " + Day.clock(high.start), color: .dearText)
                        }
                        // I dag jämförs med i går, i morgon med i dag.
                        if let before = next ? mean(prices.slots(on: now)) : model.yesterdayMean(now), let average = mean(slots) {
                            comparison(average, before, next ? "idag" : "igår")
                        }
                    }
                }
            }
        }
        .onChange(of: tomorrow) { selected = nil }
    }

    private func mean(_ slots: [Slot]) -> Double? { slots.isEmpty ? nil : slots.map(\.ore).reduce(0, +) / Double(slots.count) }
    /// Räknas på hela ören, så att skillnaden stämmer med siffrorna som visas.
    private func comparison(_ mean: Double, _ before: Double, _ day: String) -> some View {
        let diff = Int(mean.rounded() - before.rounded())
        return HStack(spacing: 8) {
            Image(systemName: diff == 0 ? "equal" : diff < 0 ? "arrow.down" : "arrow.up").fontWeight(.bold)
                .foregroundStyle(diff == 0 ? Color.muted : diff < 0 ? Color.cheapText : Color.dearText).accessibilityHidden(true)
            (diff == 0 ? Text(verbatim: "Samma snittpris som \(day)") : Text(verbatim: Fmt.ore(Double(abs(diff)))).fontWeight(.bold) + Text(verbatim: diff < 0 ? " lägre snitt än \(day)" : " högre snitt än \(day)"))
                .font(.subheadline).foregroundStyle(Color.ink)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 11)
        .background(Color.fill, in: .rect(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
