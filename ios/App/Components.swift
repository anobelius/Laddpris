import Charts
import SwiftUI

/// Lugn vit (eller mörkgrå) ruta, som på sajten.
struct Card<Content: View>: View {
    var vertical: CGFloat = 20
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, vertical)
            .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22, style: .continuous))
    }
}

struct AreaPicker: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        HStack(spacing: 8) {
            ForEach(Area.allCases) { a in
                let on = model.settings.area == a
                Button { model.settings.area = a } label: {
                    VStack(spacing: 2) {
                        Text(a.rawValue).font(.subheadline.weight(.semibold))
                        Text(a.city).font(.caption2).opacity(on ? 0.9 : 0.6).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .foregroundStyle(on ? Color(.systemBackground) : .primary)
                    .background(on ? Color.brand : Color(.tertiarySystemFill), in: .rect(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(a.rawValue) \(a.city)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: model.settings.area)
    }
}

/// Elpriset som staplar. En billig tid markeras i grönt och resten är grått. Dra med fingret för att läsa av.
struct PriceChart: View {
    let slots: [Slot]
    let now: Date
    var marked: ClosedRange<Date>?
    @Binding var selected: Date?

    /// Kvartarna slås ihop till hela timmar, så att grafen blir lugn och går att läsa på en telefon.
    private struct Hour: Identifiable { let id: Date; let end: Date; let ore: Double }
    private var hours: [Hour] {
        Dictionary(grouping: slots) { $0.start.floored(to: 3600) }.map { k, v in
            Hour(id: k, end: v.map(\.end).max()!, ore: v.map(\.ore).reduce(0, +) / Double(v.count))
        }.sorted { $0.id < $1.id }
    }

    var body: some View {
        let rows = hours, pick = selected.flatMap { d in rows.first { $0.id <= d && d < $0.end } }
        Chart {
            ForEach(rows) { h in
                RectangleMark(xStart: .value("Från", h.id.addingTimeInterval(240)), xEnd: .value("Till", h.end.addingTimeInterval(-240)),
                              yStart: .value("Noll", 0), yEnd: .value("Pris", h.ore))
                    .clipShape(.rect(cornerRadius: 3))
                    .foregroundStyle(color(h, pick: pick))
                    .accessibilityLabel("Kl. \(Day.clock(h.id))")
                    .accessibilityValue(Fmt.ore(h.ore))
            }
            if let last = rows.last, let first = rows.first, now >= first.id, now < last.end {
                RuleMark(x: .value("Nu", now)).lineStyle(StrokeStyle(lineWidth: 1.5)).foregroundStyle(.primary.opacity(0.5))
            }
            if let pick {
                RuleMark(x: .value("Vald", pick.id.addingTimeInterval(1800))).lineStyle(StrokeStyle(lineWidth: 1)).foregroundStyle(.secondary)
                    .annotation(position: .top, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        Text("\(Day.clock(pick.id))–\(Day.clock(pick.end))  \(Fmt.ore(pick.ore))")
                            .font(.caption.weight(.semibold)).monospacedDigit()
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(Color(.tertiarySystemBackground), in: .capsule)
                            .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
                    }
            }
        }
        .chartYScale(domain: scale(rows.map(\.ore)))
        .chartXScale(domain: (rows.first?.id ?? now)...(rows.last?.end ?? now.addingTimeInterval(3600)))
        .chartXAxis {
            AxisMarks(values: ticks(rows.map(\.id))) { v in
                AxisValueLabel(anchor: .top) { if let d = v.as(Date.self) { Text(String(format: "%02d", Day.hour(d))) } }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { v in
                AxisGridLine().foregroundStyle(.quaternary)
                AxisValueLabel { if let d = v.as(Double.self) { Text(Fmt.num(d, 0)) } }
            }
        }
        .chartXSelection(value: $selected)
        .sensoryFeedback(.selection, trigger: pick?.id)
        .accessibilityLabel("Elpris i öre per kilowattimme")
    }

    /// Skalan följer priserna tätt: utan det här får små minuspriser lika mycket plats som höga priser.
    private func scale(_ v: [Double]) -> ClosedRange<Double> {
        let low = min(0, v.min() ?? 0), high = max(low < 0 ? 0 : 10, v.max() ?? 10), air = (high - low) * 0.06
        return (low < 0 ? low - air : 0)...(high + air)
    }
    private func ticks(_ starts: [Date]) -> [Date] {
        let step = starts.count > 26 ? 12 : 6
        return starts.filter { Day.hour($0) % step == 0 }
    }
    private func color(_ h: Hour, pick: Hour?) -> Color {
        let on = marked.map { h.id < $0.upperBound && h.end > $0.lowerBound } ?? false
        let base = on ? Color.cheap : Color(.systemGray3)
        return h.end <= now ? base.opacity(0.4) : pick != nil && pick?.id != h.id ? base.opacity(0.55) : base
    }
}

/// Batteriet: dra i handtagen för att välja från och till, i steg om 5 %.
struct BatteryRange: View {
    @Binding var from: Double
    @Binding var to: Double
    @State private var active: Bool? // true = det nedre handtaget
    private let knob: CGFloat = 30

    var body: some View {
        GeometryReader { geo in
            let w = geo.size.width - knob, x = { (v: Double) in w * v / 100 + knob / 2 }
            ZStack(alignment: .leading) {
                Capsule().fill(Color(.tertiarySystemFill)).frame(height: 10)
                Capsule().fill(Color.brand).frame(width: max(0, x(to) - x(from)), height: 10).offset(x: x(from))
                handle("Laddnivå nu", from, x(from)) { from = min(to - 5, max(0, from + $0)) }
                handle("Ladda till", to, x(to)) { to = max(from + 5, min(100, to + $0)) }
            }
            .frame(maxHeight: .infinity)
            .contentShape(.rect)
            .gesture(DragGesture(minimumDistance: 4).onChanged { g in
                let at = { (px: CGFloat) in Double((px - knob / 2) / w) * 100 }
                if active == nil { active = abs(at(g.startLocation.x) - from) < abs(at(g.startLocation.x) - to) }
                let v = (at(g.location.x) / 5).rounded() * 5
                if active == true { from = min(to - 5, max(0, v)) } else { to = max(from + 5, min(100, v)) }
            }.onEnded { _ in active = nil })
        }
        .frame(height: 44)
        .sensoryFeedback(.selection, trigger: from)
        .sensoryFeedback(.selection, trigger: to)
    }

    private func handle(_ label: String, _ value: Double, _ x: CGFloat, step: @escaping (Double) -> Void) -> some View {
        Circle().fill(.white).shadow(color: .black.opacity(0.25), radius: 4, y: 1)
            .frame(width: knob, height: knob).offset(x: x - knob / 2)
            .accessibilityElement()
            .accessibilityLabel(label).accessibilityValue("\(Int(value)) procent")
            .accessibilityAdjustableAction { step($0 == .increment ? 5 : -5) }
    }
}

struct LoadFailed: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        ContentUnavailableView {
            Label("Elpriserna kunde inte hämtas", systemImage: "wifi.slash")
        } description: {
            Text("Kontrollera att du har nät och försök igen.")
        } actions: {
            Button("Försök igen") { Task { await model.refresh() } }.buttonStyle(.borderedProminent)
        }
    }
}
