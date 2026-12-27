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
                        Text("Elområde").font(.headline)
                        AreaPicker()
                    }
                    Text("Med moms, utan nätavgift och skatt. Elpriser från Elpriset just nu.se.").font(.caption).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Elpris")
            .refreshable { await model.refresh() }
        }
    }

    @ViewBuilder private func content(_ prices: Prices, now: Date) -> some View {
        let next = tomorrow && prices.hasTomorrow
        let slots = prices.slots(on: next ? Day.adding(1, to: now) : now)
        VStack(spacing: 14) {
            if let slot = prices.slot(at: now) {
                Card(vertical: 14) {
                    Text("Just nu, \(Day.clock(slot.start))–\(Day.clock(slot.end))").font(.subheadline).foregroundStyle(.secondary)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(Fmt.num(slot.ore, 0)).font(.system(size: 46, weight: .bold, design: .rounded)).monospacedDigit()
                            .contentTransition(.numericText(value: slot.ore))
                        Text("öre/kWh").foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            Card {
                Picker("Dag", selection: $tomorrow) { Text("Idag").tag(false); Text("Imorgon").tag(true) }.pickerStyle(.segmented)
                if tomorrow && !prices.hasTomorrow {
                    ContentUnavailableView("Inte klart än", systemImage: "clock", description: Text("Morgondagens priser kommer vanligtvis runt kl. 13."))
                } else {
                    PriceChart(slots: slots, now: now, marked: nil, selected: $selected).frame(height: 200)
                    if let low = slots.min(by: { $0.spot < $1.spot }), let high = slots.max(by: { $0.spot < $1.spot }) {
                        HStack(alignment: .top) {
                            stat("Lägst", low.ore, "kl. " + Day.clock(low.start))
                            stat("Snitt", slots.map(\.ore).reduce(0, +) / Double(slots.count), "hela dygnet")
                            stat("Högst", high.ore, "kl. " + Day.clock(high.start))
                        }
                    }
                }
            }
        }
        .onChange(of: tomorrow) { selected = nil }
    }

    private func stat(_ title: String, _ ore: Double, _ note: String) -> some View {
        VStack(spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(Fmt.ore(ore)).font(.headline).monospacedDigit()
            Text(note).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity).accessibilityElement(children: .combine)
    }
}
