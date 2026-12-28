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
                    .foregroundStyle(on ? Color.white : .primary)
                    .background(on ? Color.choice : Color(.tertiarySystemFill), in: .rect(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(a.rawValue) \(a.city)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: model.settings.area)
    }
}

/// Kvartarna sammanslagna till en hel timme, så att grafen blir lugn och går att läsa på en telefon.
struct HourPrice: Identifiable {
    let id: Date; let end: Date; let ore: Double
    static func all(_ slots: [Slot]) -> [HourPrice] {
        Dictionary(grouping: slots) { $0.start.floored(to: 3600) }.map { k, v in
            HourPrice(id: k, end: v.map(\.end).max()!, ore: v.map(\.ore).reduce(0, +) / Double(v.count))
        }.sorted { $0.id < $1.id }
    }
}

/// Billigt, medel eller dyrt jämfört med resten av dygnet, i tredjedelar som på sajten.
enum PriceLevel {
    case low, mid, high
    init(_ ore: Double, in day: [HourPrice]) {
        let low = day.map(\.ore).min() ?? 0, high = day.map(\.ore).max() ?? 0
        self = high - low < 0.5 || ore <= low + (high - low) / 3 ? .low : ore >= low + (high - low) * 2 / 3 ? .high : .mid
    }
    var name: String { self == .low ? "Billigt" : self == .mid ? "Medelpris" : "Dyrt" }
    var color: Color { self == .low ? .cheap : self == .mid ? Color(.systemYellow) : Color(.systemOrange) }
}

/// Elpriset som staplar. Dra med fingret för att läsa av varje kvart: priset visas i rubriken ovanför.
struct PriceChart: View {
    let slots: [Slot]
    let now: Date
    /// Den allra billigaste laddningen, och hela tiden som är nästan lika billig i en ljusare ton.
    var best: ClosedRange<Date>?
    var span: ClosedRange<Date>?
    /// Färgar varje timme efter om den är billig eller dyr.
    var levels = false
    @Binding var selected: Date?

    var body: some View {
        let rows = HourPrice.all(slots), pick = selected.flatMap { d in slots.first { $0.start <= d && d < $0.end } }
        let scale = scale(rows.map(\.ore))
        Chart {
            if let best {
                RectangleMark(xStart: .value("Från", best.lowerBound), xEnd: .value("Till", best.upperBound),
                              yStart: .value("Lägst", scale.lowerBound), yEnd: .value("Högst", scale.upperBound))
                    .foregroundStyle(Color.cheap.opacity(0.12))
                    .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        Text((span == nil ? "Ladda " : "Billigast ") + Day.clock(best.lowerBound) + "–" + Day.clock(best.upperBound))
                            .font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(Color.cheapText).fixedSize()
                    }
                    .accessibilityHidden(true)
            }
            ForEach(rows) { h in
                RectangleMark(xStart: .value("Från", h.id.addingTimeInterval(240)), xEnd: .value("Till", h.end.addingTimeInterval(-240)),
                              yStart: .value("Noll", 0), yEnd: .value("Pris", h.ore))
                    .clipShape(.rect(cornerRadius: 3))
                    .foregroundStyle(color(h, rows, pick: pick))
                    .accessibilityLabel("Kl. \(Day.clock(h.id))")
                    .accessibilityValue(Fmt.ore(h.ore))
            }
            if let last = rows.last, let first = rows.first, now >= first.id, now < last.end {
                RuleMark(x: .value("Nu", now)).lineStyle(StrokeStyle(lineWidth: 1.5)).foregroundStyle(.primary.opacity(pick == nil ? 0.6 : 0.25))
            }
            if let midnight = rows.dropFirst().first(where: { Day.hour($0.id) == 0 }) {
                RuleMark(x: .value("Midnatt", midnight.id)).lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3])).foregroundStyle(.tertiary)
            }
            if let pick {
                RuleMark(x: .value("Vald", pick.start.addingTimeInterval(pick.end.timeIntervalSince(pick.start) / 2)))
                    .lineStyle(StrokeStyle(lineWidth: 2)).foregroundStyle(.primary)
            }
        }
        .chartYScale(domain: scale)
        .chartXScale(domain: (rows.first?.id ?? now)...(rows.last?.end ?? now.addingTimeInterval(3600)))
        .chartXAxis {
            AxisMarks(values: ticks(rows.map(\.id))) { v in
                AxisValueLabel(anchor: .top, collisionResolution: .disabled) {
                    if let d = v.as(Date.self) { Text(Day.hour(d) == 0 ? "Imorgon" : String(format: "%02d", Day.hour(d))).fixedSize() }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { v in
                AxisGridLine().foregroundStyle(.quaternary)
                AxisValueLabel { if let d = v.as(Double.self) { Text(Fmt.num(d, 0)) } }
            }
        }
        .chartXSelection(value: $selected)
        .padding(.top, best == nil ? 0 : 18)
        .sensoryFeedback(.selection, trigger: pick?.start)
        .accessibilityLabel("Elpris i öre per kilowattimme")
    }

    /// Skalan följer priserna tätt: utan det här får små minuspriser lika mycket plats som höga priser.
    private func scale(_ v: [Double]) -> ClosedRange<Double> {
        let low = min(0, v.min() ?? 0), high = max(low < 0 ? 0 : 10, v.max() ?? 10), air = (high - low) * 0.06
        return (low < 0 ? low - air : 0)...(high + air)
    }
    /// Var tredje timme, eller var sjätte när morgondagen är med. Första midnatten behövs inte.
    private func ticks(_ starts: [Date]) -> [Date] {
        let step = starts.count > 26 ? 6 : 3
        return starts.dropFirst().filter { Day.hour($0) % step == 0 }
    }
    private func color(_ h: HourPrice, _ rows: [HourPrice], pick: Slot?) -> Color {
        func inside(_ r: ClosedRange<Date>?) -> Bool { r.map { h.id < $0.upperBound && h.end > $0.lowerBound } ?? false }
        let base = levels ? PriceLevel(h.ore, in: rows).color : inside(best) ? Color.cheap : inside(span) ? Color.cheap.opacity(0.5) : Color(.systemGray3)
        if let pick { return pick.start >= h.id && pick.start < h.end ? base : base.opacity(0.45) }
        return h.end <= now ? base.opacity(0.4) : base
    }
}

/// Grafen på fliken Ladda. Har eget minne för fingret, så att resten av sidan inte räknas om när man drar.
struct ChartCard: View {
    let slots: [Slot]
    let now: Date
    let best, span: ClosedRange<Date>?
    let note: String
    @State private var selected: Date?

    var body: some View {
        let pick = selected.flatMap { d in slots.first { $0.start <= d && d < $0.end } }
        Card {
            if let slot = pick ?? slots.first(where: { $0.start <= now && now < $0.end }) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(pick == nil ? "Elpris just nu" : slot.title(now: now)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(Fmt.num(slot.ore, 0)).font(.system(size: 34, weight: .bold, design: .rounded)).monospacedDigit()
                        Text("öre/kWh").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            PriceChart(slots: slots, now: now, best: best, span: span, selected: $selected).frame(height: 170)
            Text(note).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

extension Slot {
    /// "Kl. 14:45–15:00" eller "Imorgon kl. 14:45–15:00".
    func title(now: Date) -> String { (Day.same(start, now) ? "Kl. " : "Imorgon kl. ") + Day.clock(start) + "–" + Day.clock(end) }
}

/// Batteriet med hur mycket och hur länge bilen laddar. Resten av sidan räknas om först när man släpper.
struct BatteryCard: View {
    let kwh: Double
    /// Timmar för varje procent av batteriet.
    let hours: Double
    @Binding var from: Double
    @Binding var to: Double
    @State private var live: ClosedRange<Double>?

    var body: some View {
        let part = live.map { $0.upperBound - $0.lowerBound } ?? to - from
        Card {
            Text("Batteri").font(.headline)
            BatteryRange(from: $from, to: $to, live: $live)
            HStack(alignment: .firstTextBaseline) {
                Text("Laddar ").foregroundStyle(.secondary) + Text("\(Fmt.num(kwh * part / 100, 0)) kWh").fontWeight(.semibold)
                Spacer()
                Text("ca ").foregroundStyle(.secondary) + Text(Fmt.duration(hours * part)).fontWeight(.semibold)
            }
            .monospacedDigit()
        }
    }
}

/// Batteriet: grått finns redan i bilen, grönt är det som laddas. Kanterna följer fingret och stannar på hela 10 %.
struct BatteryRange: View {
    @Binding var from: Double
    @Binding var to: Double
    /// Nivåerna medan man drar, avrundade till hela 10 %.
    @Binding var live: ClosedRange<Double>?
    @State private var low: Bool? // true = den nedre kanten
    @State private var raw = 0.0
    @GestureState private var touching = false

    var body: some View {
        HStack(spacing: 3) {
            GeometryReader { geo in bar(geo.size) }
            UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4).fill(Color(.systemGray4)).frame(width: 5, height: 22)
        }
        .frame(height: 68)
        .sensoryFeedback(.selection, trigger: live)
        // Körs också när rullningen tar över draget, så att det man har valt aldrig försvinner.
        .onChange(of: touching) { if !touching { finish() } }
    }

    private func finish() {
        withAnimation(.snappy(duration: 0.2)) {
            if let live {
                if live.lowerBound != from { from = live.lowerBound }
                if live.upperBound != to { to = live.upperBound }
            }
            live = nil; low = nil
        }
    }

    private func bar(_ size: CGSize) -> some View {
        let w = size.width, a = low == true ? raw : from, b = low == false ? raw : to
        let has = w * a / 100, new = max(0, w * (b - a) / 100), rest = max(0, w - has - new)
        let v0 = Int(live?.lowerBound ?? from), v1 = Int(live?.upperBound ?? to)
        let first = "\(v0) %", last = "\(v1) %", both = "\(v0) till \(v1) %"
        // Siffrorna står där de får plats, så att de aldrig krockar.
        let inGrey = has >= 62, inGreen = new >= (inGrey ? 88 : 156), after = rest >= 70
        return ZStack(alignment: .leading) {
            Color(.tertiarySystemFill)
            Color(.systemGray3).frame(width: has)
            UnevenRoundedRectangle(bottomTrailingRadius: min(14, new / 2), topTrailingRadius: min(14, new / 2), style: .continuous)
                .fill(Color.cheap).frame(width: new).offset(x: has)
            HStack(spacing: 0) {
                number(inGrey ? (inGreen || after ? first : both) : "", .primary).padding(.leading, 12).frame(width: has, alignment: .leading)
                HStack(spacing: 8) {
                    grip
                    if new >= 28 {
                        if !inGrey && inGreen { number(first, .black) }
                        Spacer(minLength: 0)
                        if inGreen { number(last, .black) }
                        grip
                    }
                }
                .padding(.horizontal, new >= 28 ? 7 : 0).frame(width: new)
                number(inGreen ? "" : inGrey ? (after ? last : "") : both, .primary).padding(.leading, 10).frame(width: rest, alignment: .leading)
            }
        }
        .frame(width: w, height: size.height)
        .clipShape(.rect(cornerRadius: 18, style: .continuous))
        .contentShape(.rect)
        .gesture(DragGesture(minimumDistance: 4).updating($touching) { _, on, _ in on = true }.onChanged { g in
            let start = Double(g.startLocation.x / w) * 100
            let edge = low ?? (abs(start - from) < abs(start - to))
            // Kanten flyttas lika långt som fingret, utan att hoppa till det.
            let v = (edge ? from : to) + Double(g.translation.width / w) * 100
            raw = edge ? min(max(0, to - 10), max(0, v)) : max(min(100, from + 10), min(100, v))
            low = edge
            let step = (raw / 10).rounded() * 10
            let new = edge ? min(max(0, to - 10), step)...to : from...max(min(100, from + 10), step)
            if new != live { live = new }
        })
        .accessibilityRepresentation {
            VStack {
                Slider(value: Binding { from } set: { from = min(max(0, to - 10), max(0, $0)) }, in: 0...100, step: 10) { Text("Laddnivå nu") }
                Slider(value: Binding { to } set: { to = max(min(100, from + 10), min(100, $0)) }, in: 0...100, step: 10) { Text("Ladda till") }
            }
        }
    }

    private func number(_ text: String, _ color: Color) -> some View {
        Text(text).font(.system(size: 20, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(color).fixedSize()
    }
    private var grip: some View { Capsule().fill(.black.opacity(0.35)).frame(width: 4, height: 26) }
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
