import SwiftUI

/// Elpriset i ditt elområde, i dag och i morgon.
struct PriceView: View {
    @Environment(AppModel.self) private var model
    @State private var tomorrow = false
    @State private var selected: Date?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if let prices = model.prices {
                        TimelineView(.everyMinute) { t in content(prices, now: t.date) }
                    } else if model.failed {
                        Card { LoadFailed() }
                    } else {
                        Card { ProgressView("Hämtar elpriserna").frame(maxWidth: .infinity, minHeight: 160) }
                    }
                    // Längst ner: de flesta väljer elområde en enda gång.
                    Card(vertical: 16) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("Elområde").font(.headline)
                            Spacer()
                            Text("just nu").font(.subheadline).foregroundStyle(.secondary)
                        }
                        TimelineView(.everyMinute) { t in AreaPicker(now: t.date) }
                    }
                    Text("Grönt i grafen är dygnets billiga timmar. Med moms, utan nätavgift och skatt. Elpriser från Elpriset just nu.se.").font(.caption).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            #if DEBUG
            .defaultScrollAnchor(UserDefaults.standard.bool(forKey: "ner") ? .bottom : .top)
            #endif
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Elpris")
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
                Card(vertical: 14) {
                    if let text = Outlook.text(prices, now: now, hourly: model.settings.contract == .hour) {
                        Text(text).font(.title3.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                    }
                    HStack {
                        Text(pick == nil ? "Just nu, \(Day.clock(slot.start))–\(Day.clock(slot.end))" : slot.title(now: now)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                        Spacer()
                        // Hela timmens pris, så att märket stämmer med det gröna i grafen.
                        LevelBadge(level: PriceLevel(day.last { $0.id <= slot.start }?.ore ?? slot.ore, in: day))
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(Fmt.num(slot.ore, 0)).font(.system(size: 66, weight: .bold, design: .rounded)).monospacedDigit()
                            .lineLimit(1).minimumScaleFactor(0.6)
                        Text("öre/kWh").font(.system(.title3, design: .rounded).weight(.semibold)).foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            Card {
                Picker("Dag", selection: $tomorrow) { Text("Idag").tag(false); Text("Imorgon").tag(true) }.pickerStyle(.segmented)
                if tomorrow && !prices.hasTomorrow {
                    ContentUnavailableView("Inte klart än", systemImage: "clock", description: Text("Morgondagens priser kommer vanligtvis runt kl. 13."))
                } else {
                    PriceChart(slots: slots, now: now, levels: true, selected: $selected).frame(height: 220)
                    if let low = slots.min(by: { $0.spot < $1.spot }), let high = slots.max(by: { $0.spot < $1.spot }) {
                        HStack(alignment: .top) {
                            stat("Lägst", low.ore, "kl. " + Day.clock(low.start), .cheapText)
                            stat("Snitt", slots.map(\.ore).reduce(0, +) / Double(slots.count), "hela dygnet")
                            stat("Högst", high.ore, "kl. " + Day.clock(high.start), .dearText)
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
                .foregroundStyle(diff == 0 ? Color.secondary : diff < 0 ? Color.cheapText : Color.dearText).accessibilityHidden(true)
            (diff == 0 ? Text(verbatim: "Samma snittpris som \(day)") : Text(verbatim: Fmt.ore(Double(abs(diff)))).fontWeight(.bold) + Text(verbatim: diff < 0 ? " lägre snitt än \(day)" : " högre snitt än \(day)"))
                .font(.subheadline).monospacedDigit()
        }
        .frame(maxWidth: .infinity).padding(.vertical, 10)
        .background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func stat(_ title: String, _ ore: Double, _ note: String, _ color: Color = .primary) -> some View {
        VStack(spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(Fmt.ore(ore)).font(.system(.title2, design: .rounded).bold()).monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6)
            Text(note).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity).accessibilityElement(children: .combine)
    }
}
