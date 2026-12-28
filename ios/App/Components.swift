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

/// Batteriet: grått finns redan i bilen, svart är det som laddas. Dra i kanterna, i steg om 5 %.
struct BatteryRange: View {
    @Binding var from: Double
    @Binding var to: Double
    @State private var active: Bool? // true = den nedre kanten

    var body: some View {
        HStack(spacing: 3) {
            GeometryReader { geo in bar(geo.size) }
            UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4).fill(Color(.systemGray4)).frame(width: 5, height: 22)
        }
        .frame(height: 64)
        .sensoryFeedback(.selection, trigger: from)
        .sensoryFeedback(.selection, trigger: to)
    }

    private func bar(_ size: CGSize) -> some View {
        let w = size.width, has = w * from / 100, new = w * (to - from) / 100, rest = w - has - new
        let low = "\(Int(from)) %", high = "\(Int(to)) %", both = "\(Int(from)) till \(Int(to)) %"
        // Siffrorna står där de får plats, så att de aldrig krockar.
        let inGrey = has >= 56, inBlack = new >= (inGrey ? 72 : 130), after = rest >= 62
        return ZStack(alignment: .leading) {
            Color(.tertiarySystemFill)
            Color(.systemGray3).frame(width: has)
            UnevenRoundedRectangle(bottomTrailingRadius: min(14, new / 2), topTrailingRadius: min(14, new / 2), style: .continuous)
                .fill(Color.brand).frame(width: new).offset(x: has)
            HStack(spacing: 0) {
                number(inGrey ? (inBlack || after ? low : both) : "", .primary).padding(.leading, 12).frame(width: has, alignment: .leading)
                HStack(spacing: 8) {
                    grip
                    if new >= 28 {
                        if !inGrey && inBlack { number(low, Color(.systemBackground)) }
                        Spacer(minLength: 0)
                        if inBlack { number(high, Color(.systemBackground)) }
                        grip
                    }
                }
                .padding(.horizontal, new >= 28 ? 7 : 0).frame(width: new)
                number(inBlack ? "" : inGrey ? (after ? high : "") : both, .primary).padding(.leading, 10).frame(width: rest, alignment: .leading)
            }
        }
        .frame(width: w, height: size.height)
        .clipShape(.rect(cornerRadius: 18, style: .continuous))
        .contentShape(.rect)
        .gesture(DragGesture(minimumDistance: 4).onChanged { g in
            let at = { (px: CGFloat) in Double(px / w) * 100 }
            if active == nil { active = abs(at(g.startLocation.x) - from) < abs(at(g.startLocation.x) - to) }
            let v = (at(g.location.x) / 5).rounded() * 5
            if active == true { from = min(to - 5, max(0, v)) } else { to = max(from + 5, min(100, v)) }
        }.onEnded { _ in active = nil })
        .accessibilityRepresentation {
            VStack {
                Slider(value: Binding { from } set: { from = min(to - 5, max(0, $0)) }, in: 0...100, step: 5) { Text("Laddnivå nu") }
                Slider(value: Binding { to } set: { to = max(from + 5, min(100, $0)) }, in: 0...100, step: 5) { Text("Ladda till") }
            }
        }
    }

    private func number(_ text: String, _ color: Color) -> some View {
        Text(text).font(.system(size: 17, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(color).fixedSize()
    }
    private var grip: some View { Capsule().fill(Color(.systemBackground).opacity(0.75)).frame(width: 4, height: 24) }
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
