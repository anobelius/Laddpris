import Charts
import SwiftUI

/// Elområdena, med priset just nu när now är satt.
struct AreaPicker: View {
    @Environment(AppModel.self) private var model
    /// Med priset just nu i varje elområde, på fliken Elpris.
    var now: Date?
    var body: some View {
        HStack(spacing: 8) {
            ForEach(Area.allCases) { a in
                let on = model.settings.area == a, ore = now.flatMap { model.price(a, at: $0) }
                Button { model.choose(a) } label: {
                    VStack(spacing: 2) {
                        Text(a.rawValue).rubrik(17, .headline)
                        Text(a.city).font(.caption2).foregroundStyle(on ? Color.onBrand.opacity(0.85) : .muted).lineLimit(1).minimumScaleFactor(0.7)
                        if now != nil {
                            Text(ore.map { Fmt.ore($0) } ?? "–").rubrik(18, .headline)
                                .lineLimit(1).minimumScaleFactor(0.6).padding(.top, 4).padding(.horizontal, 4)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: now == nil ? 48 : 84)
                    .foregroundStyle(on ? Color.onBrand : .ink)
                    .background(on ? Color.brand : .fill, in: .rect(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(a.rawValue) \(a.city)" + (ore.map { ", " + Fmt.ore($0) } ?? ""))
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
enum PriceLevel: CaseIterable {
    case low, mid, high
    init(_ ore: Double, in day: [HourPrice]) {
        let low = day.map(\.ore).min() ?? 0, high = day.map(\.ore).max() ?? 0
        self = high - low < 0.5 || ore <= low + (high - low) / 3 ? .low : ore >= low + (high - low) * 2 / 3 ? .high : .mid
    }
    var name: String { self == .low ? "Billigt" : self == .mid ? "Medelpris" : "Dyrt" }
    var color: Color { self == .low ? .cheapText : self == .mid ? .midText : .dearText }
    /// På den mörkgröna rutan.
    var onDeep: Color { self == .low ? Color(red: 126 / 255, green: 226 / 255, blue: 160 / 255) : self == .mid ? Color(red: 1, green: 184 / 255, blue: 77 / 255) : Color(red: 1, green: 157 / 255, blue: 151 / 255) }
}

/// Elpriset som en mjuk linje genom timmarnas snitt, som på sajten. I timmen som pågår går den genom kvarten just nu.
struct PriceCurve {
    struct Point: Identifiable { let id: Date; let ore: Double }
    private let knots: [Point]

    init(_ rows: [HourPrice], current: Slot?) {
        var k = rows.map { h -> Point in
            if let c = current, c.start >= h.id, c.start < h.end { return Point(id: c.middle, ore: c.ore) }
            return Point(id: h.id.addingTimeInterval(h.end.timeIntervalSince(h.id) / 2), ore: h.ore)
        }
        if let first = rows.first, let last = rows.last {
            k.insert(Point(id: first.id, ore: k[0].ore), at: 0)
            k.append(Point(id: last.end, ore: k[k.count - 1].ore))
        }
        knots = k
    }
    func ore(at t: Date) -> Double {
        guard let i = knots.firstIndex(where: { $0.id >= t }), i > 0 else { return (knots.first.map { t <= $0.id } ?? true ? knots.first : knots.last)?.ore ?? 0 }
        let a = knots[i - 1], b = knots[i], u = t.timeIntervalSince(a.id) / max(1, b.id.timeIntervalSince(a.id))
        return a.ore + (b.ore - a.ore) * u * u * (3 - 2 * u)
    }
    var points: [Point] {
        guard let a = knots.first?.id, let b = knots.last?.id else { return [] }
        return stride(from: 0, through: b.timeIntervalSince(a), by: 600).map { let t = a.addingTimeInterval($0); return Point(id: t, ore: ore(at: t)) }
    }
}

/// "Billigt", "Medelpris" eller "Dyrt". Rutan är alltid lika bred och texterna tonas över i varandra.
struct LevelBadge: View {
    let level: PriceLevel
    var body: some View {
        ZStack {
            ForEach(PriceLevel.allCases, id: \.self) { l in
                HStack(spacing: 6) {
                    Circle().fill(l.color).frame(width: 9, height: 9)
                    Text(l.name).font(.subheadline.weight(.semibold)).foregroundStyle(l.color)
                }
                .fixedSize().opacity(l == level ? 1 : 0)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 6).background(level.color.opacity(0.14), in: .capsule)
        .animation(.easeInOut(duration: 0.25), value: level)
        .accessibilityElement(children: .ignore).accessibilityLabel(level.name)
    }
}

/// Dra med fingret för att läsa av varje kvart: priset visas i rubriken ovanför.
struct PriceChart: View {
    let slots: [Slot]
    let now: Date
    /// Den allra billigaste laddningen, och hela tiden som är nästan lika billig i en ljusare ton.
    var best: ClosedRange<Date>?
    var span: ClosedRange<Date>?
    /// Visar dygnets billiga timmar i stället för en laddning.
    var levels = false
    /// Tiderna då effektavgiften gäller, som en orange rand längst ner.
    var fee: [PowerFee.Time] = []
    @Binding var selected: Date?

    var body: some View {
        let rows = HourPrice.all(slots), pick = selected.flatMap { d in slots.first { $0.start <= d && d < $0.end } }
        let current = slots.first { $0.start <= now && now < $0.end }
        let curve = PriceCurve(rows, current: current), points = curve.points
        let scale = self.scale(points.map(\.ore), strip: !fee.isEmpty), start = rows.first?.id ?? now, end = rows.last?.end ?? now.addingTimeInterval(3600)
        let cheap = levels ? Self.cheapTimes(rows) : []
        let longest = cheap.max { $0.upperBound.timeIntervalSince($0.lowerBound) < $1.upperBound.timeIntervalSince($1.lowerBound) }
        let stops = self.stops(levels ? cheap : (span ?? best).map { [$0] } ?? [], start, end)
        Chart {
            ForEach(cheap, id: \.lowerBound) { r in
                band(r, scale, 0.18).annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                    if r == longest { label("Billigt", r.lowerBound, r.upperBound) }
                }
            }
            if let span { band(span, scale, 0.13) }
            if let best {
                band(best, scale, span == nil ? 0.18 : 0.3)
                    .annotation(position: .top, spacing: 4, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        label(span == nil ? "Ladda" : "Billigast", best.lowerBound, Fmt.end(best.upperBound, from: best.lowerBound))
                    }
            }
            ForEach(fee, id: \.start) { f in
                RectangleMark(xStart: .value("Från", max(start, f.start)), xEnd: .value("Till", min(end, f.end)),
                              yStart: .value("Lägst", scale.lowerBound), yEnd: .value("Högst", scale.lowerBound + (scale.upperBound - scale.lowerBound) * 0.035))
                    .foregroundStyle(Color(.systemOrange).opacity(f.strong ? 1 : 0.45))
            }
            ForEach(points) { p in
                LineMark(x: .value("Tid", p.id), y: .value("Pris", p.ore))
                    .lineStyle(StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                    .foregroundStyle(LinearGradient(stops: stops, startPoint: .leading, endPoint: .trailing))
                    .alignsMarkStylesWithPlotArea()
            }
            if let midnight = rows.dropFirst().first(where: { Day.hour($0.id) == 0 }) {
                RuleMark(x: .value("Midnatt", midnight.id)).lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3])).foregroundStyle(.tertiary)
            }
            if let current {
                // Det som redan har varit tonas ned.
                RectangleMark(xStart: .value("Från", start), xEnd: .value("Nu", current.middle), yStart: .value("Lägst", scale.lowerBound), yEnd: .value("Högst", scale.upperBound))
                    .foregroundStyle(Color.card.opacity(0.6))
                RuleMark(x: .value("Nu", current.middle)).lineStyle(StrokeStyle(lineWidth: 1)).foregroundStyle(Color.muted)
                dot(current.middle, current.ore)
            }
            if let pick {
                RuleMark(x: .value("Vald", pick.middle)).lineStyle(StrokeStyle(lineWidth: 2)).foregroundStyle(.primary)
                dot(pick.middle, curve.ore(at: pick.middle))
            }
        }
        .chartYScale(domain: scale)
        .chartXScale(domain: start...end)
        .chartXAxis {
            AxisMarks(values: ticks(rows.map(\.id))) { v in
                AxisValueLabel(anchor: .top, collisionResolution: .disabled) {
                    if let d = v.as(Date.self) { Text(Day.hour(d) == 0 ? "Imorgon" : String(format: "%02d", Day.hour(d))).foregroundStyle(Color.muted).fixedSize() }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { v in
                AxisGridLine().foregroundStyle(Color.line)
                AxisValueLabel { if let d = v.as(Double.self) { Text(Fmt.num(d, 0)).foregroundStyle(Color.muted) } }
            }
        }
        .chartXSelection(value: $selected)
        .padding(.top, best == nil && !levels ? 0 : 18)
        .sensoryFeedback(.selection, trigger: pick?.start)
        .accessibilityLabel("Elpris i öre per kilowattimme")
        .accessibilityChildren {
            HStack { ForEach(rows) { h in Rectangle().accessibilityLabel("Kl. \(Day.clock(h.id))").accessibilityValue(Fmt.ore(h.ore)) } }
        }
    }

    /// Dygnets billiga timmar i en följd, så som märket Billigt räknar dem.
    static func cheapTimes(_ rows: [HourPrice]) -> [ClosedRange<Date>] {
        rows.filter { PriceLevel($0.ore, in: rows) == .low }.reduce(into: []) { out, h in
            if let last = out.last, last.upperBound == h.id { out[out.count - 1] = last.lowerBound...h.end } else { out.append(h.id...h.end) }
        }
    }
    private func label(_ word: String, _ from: Date, _ to: Date) -> some View {
        Text("\(word) \(Day.clock(from))–\(Day.clock(to))").font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(Color.brand).fixedSize()
    }
    private func band(_ r: ClosedRange<Date>, _ y: ClosedRange<Double>, _ strength: Double) -> some ChartContent {
        RectangleMark(xStart: .value("Från", r.lowerBound), xEnd: .value("Till", r.upperBound), yStart: .value("Lägst", y.lowerBound), yEnd: .value("Högst", y.upperBound))
            .foregroundStyle(Color.brand.opacity(strength))
    }
    private func dot(_ t: Date, _ ore: Double) -> some ChartContent {
        PointMark(x: .value("Tid", t), y: .value("Pris", ore)).symbol {
            Circle().fill(Color.brand).frame(width: 11, height: 11).overlay { Circle().stroke(Color.card, lineWidth: 2) }
        }
    }
    /// Linjen är grön under den billiga tiden och grå annars.
    private func stops(_ green: [ClosedRange<Date>], _ start: Date, _ end: Date) -> [Gradient.Stop] {
        func at(_ t: Date) -> Double { min(1, max(0, t.timeIntervalSince(start) / max(1, end.timeIntervalSince(start)))) }
        let grey = Color.muted.opacity(0.75)
        var out: [Gradient.Stop] = [.init(color: grey, location: 0)]
        for r in green {
            let a = at(r.lowerBound), b = at(r.upperBound)
            out += [.init(color: grey, location: a), .init(color: .brand, location: a), .init(color: .brand, location: b), .init(color: grey, location: b)]
        }
        return out + [.init(color: grey, location: 1)]
    }

    /// Skalan följer priserna tätt: utan det här får små minuspriser lika mycket plats som höga priser.
    private func scale(_ v: [Double], strip: Bool) -> ClosedRange<Double> {
        let low = min(0, v.min() ?? 0), high = max(low < 0 ? 0 : 10, v.max() ?? 10), air = (high - low) * 0.06
        // Randen för effektavgiften får en egen plats under kurvan.
        return (low < 0 ? low - air : 0) - (strip ? (high - low) * 0.07 : 0)...(high + air)
    }
    /// Var tredje timme, eller var sjätte när morgondagen är med. Första midnatten behövs inte.
    private func ticks(_ starts: [Date]) -> [Date] {
        let step = starts.count > 26 ? 6 : 3
        return starts.dropFirst().filter { Day.hour($0) % step == 0 }
    }
}

/// En rad i förklaringen under grafen.
struct ChartKey: Identifiable {
    enum Kind { case best, span, fee }
    let kind: Kind
    let title, text: String
    var id: Kind { kind }
    var color: Color { kind == .fee ? Color(.systemOrange) : Color.brand.opacity(kind == .best ? 0.45 : 0.16) }
}

/// Grafen på fliken Ladda. Har eget minne för fingret, så att resten av sidan inte räknas om när man drar.
struct ChartCard: View {
    let slots: [Slot]
    let now: Date
    let best, span: ClosedRange<Date>?
    let fee: [PowerFee.Time]
    let key: [ChartKey]
    let note: String
    @State private var selected: Date?

    var body: some View {
        let pick = selected.flatMap { d in slots.first { $0.start <= d && d < $0.end } }
        Card {
            if let slot = pick ?? slots.first(where: { $0.start <= now && now < $0.end }) {
                CardTitle("Elpriset idag och imorgon")
                VStack(alignment: .leading, spacing: 0) {
                    Text(pick == nil ? "Just nu" : slot.title(now: now)).font(.subheadline).foregroundStyle(Color.muted).monospacedDigit()
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(Fmt.num(slot.ore, 0)).rubrik(32, .title)
                        Text("öre/kWh").font(.subheadline).foregroundStyle(Color.muted)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            PriceChart(slots: slots, now: now, best: best, span: span, fee: fee, selected: $selected).frame(height: 170)
            ForEach(key) { k in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    RoundedRectangle(cornerRadius: 3).fill(k.color).frame(width: 14, height: k.kind == .fee ? 5 : 12).alignmentGuide(.firstTextBaseline) { $0[.bottom] + (k.kind == .fee ? 2 : 0) }.accessibilityHidden(true)
                    (Text(k.title).fontWeight(.semibold) + Text(" " + k.text).foregroundStyle(Color.muted)).font(.caption).monospacedDigit().fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
            Text(note).note()
        }
    }
}

extension Slot {
    var middle: Date { start.addingTimeInterval(end.timeIntervalSince(start) / 2) }
    /// "Kl. 14:45–15:00" eller "Imorgon kl. 14:45–15:00".
    func title(now: Date) -> String { (Day.same(start, now) ? "Kl. " : "Imorgon kl. ") + Day.clock(start) + "–" + Day.clock(end) }
}

/// Batteriet med hur mycket och hur länge bilen laddar, och när den ska vara klar. Resten av sidan räknas om först när man släpper.
struct BatteryCard: View {
    let kwh: Double
    /// Timmar för varje procent av batteriet.
    let hours: Double
    @Binding var from: Double
    @Binding var to: Double
    @Binding var ready: Int?
    /// Bilen hinner inte bli klar i tid.
    let late: Bool
    let readyText: String?
    @State private var live: ClosedRange<Double>?
    /// Egen ligger kvar även när den egna tiden råkar bli 07:00.
    @State private var own = false
    private static let quick = [360, 420, 480]

    var body: some View {
        let part = live.map { $0.upperBound - $0.lowerBound } ?? to - from
        Card(vertical: 18) {
            HStack(alignment: .firstTextBaseline) {
                CardTitle("Batteri")
                Spacer(minLength: 8)
                (Text("\(Fmt.num(kwh * part / 100, 0)) kWh").fontWeight(.semibold) + Text(" · ca ").foregroundStyle(Color.muted) + Text(Fmt.duration(hours * part)).fontWeight(.semibold))
                    .font(.subheadline).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
            }
            BatteryRange(from: $from, to: $to, live: $live)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Klar senast").font(.subheadline.weight(.semibold)).accessibilityHidden(true)
                    Spacer()
                    Menu {
                        Picker("Klar senast", selection: Binding { choice } set: { v in
                            own = v < 0
                            // Egen börjar på en tid som inte är någon av snabbvalen.
                            ready = v == 0 ? nil : v > 0 ? v : ready ?? 390
                        }) {
                            Text("Ingen tid").tag(0)
                            ForEach(Self.quick, id: \.self) { Text("Kl. " + Ready.text($0)).tag($0) }
                            Text("Egen tid").tag(-1)
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text(ready.map { "Kl. " + Ready.text($0) } ?? "Ingen tid").monospacedDigit()
                            Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.bold)).accessibilityHidden(true)
                        }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.brandDark).padding(.horizontal, 14).frame(minHeight: 36).background(Color.brandSoft, in: .capsule)
                        .frame(minHeight: 44).contentShape(.rect)
                    }
                    .accessibilityLabel("Klar senast").accessibilityValue(ready.map { "Klockan " + Ready.text($0) } ?? "Ingen tid")
                    .sensoryFeedback(.selection, trigger: ready)
                }
                if let ready, choice == -1 {
                    DatePicker("Egen tid", selection: Binding { Ready.time(ready, on: .now) } set: { t in
                        let c = Day.calendar.dateComponents([.hour, .minute], from: t)
                        self.ready = c.hour! * 60 + c.minute!
                    }, displayedComponents: .hourAndMinute)
                    .font(.subheadline).environment(\.timeZone, Day.calendar.timeZone).environment(\.locale, Locale(identifier: "sv_SE"))
                }
                if ready != nil {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if late { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color(.systemOrange)).accessibilityLabel("Observera") }
                        Text(late ? "Bilen hinner inte bli klar till dess. Välj en senare tid, ladda till en lägre nivå eller starta nu." : (readyText.map { $0 + " " } ?? "") + "Gäller varje dag tills du väljer Ingen tid.")
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .font(.footnote).foregroundStyle(late ? Color.ink : .muted)
                }
            }
            .padding(.top, -4).padding(.bottom, ready == nil ? -8 : 0)
        }
    }
    private var choice: Int { ready.map { !own && Self.quick.contains($0) ? $0 : -1 } ?? 0 }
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
            UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4).fill(Color.track).frame(width: 5, height: 22)
        }
        .frame(height: 60)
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
        // Får de inte plats var för sig står de tillsammans där det är bredast.
        let first = "\(v0) %", last = "\(v1) %", both = "\(v0) till \(v1) %"
        // Siffrorna står där de får plats, så att de aldrig krockar.
        let inGrey = has >= 62, inGreen = new >= (inGrey ? 88 : 156), after = rest >= 70
        let apart = inGreen || (inGrey && after), rooms = [has - 18, new - 38, rest - 16], room = rooms.max()!, place = apart ? -1 : rooms.firstIndex(of: room)!
        return ZStack(alignment: .leading) {
            Color.fill
            Color.track.frame(width: has)
            UnevenRoundedRectangle(bottomTrailingRadius: min(14, new / 2), topTrailingRadius: min(14, new / 2), style: .continuous)
                .fill(Color.cheap).frame(width: new).offset(x: has)
            HStack(spacing: 0) {
                Group { if place == 0 { fitted(both, .primary, room) } else { number(inGrey && apart ? first : "", .primary) } }
                    .padding(.leading, 12).frame(width: has, alignment: .leading)
                HStack(spacing: 8) {
                    grip
                    if new >= 28 {
                        if !inGrey && inGreen { number(first, .black) }
                        if place == 1 { fitted(both, .black, room) }
                        Spacer(minLength: 0)
                        if inGreen { number(last, .black) }
                        grip
                    }
                }
                .padding(.horizontal, new >= 28 ? 7 : 0).frame(width: new)
                Group { if place == 2 { fitted(both, .primary, room) } else { number(!inGreen && apart ? last : "", .primary) } }
                    .padding(.leading, 10).frame(width: rest, alignment: .leading)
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
        Text(text).font(.custom("SchibstedGrotesk-Bold", fixedSize: 19)).tracking(-0.3).foregroundStyle(color).fixedSize()
    }
    private func fitted(_ text: String, _ color: Color, _ width: CGFloat) -> some View {
        Text(text).font(.custom("SchibstedGrotesk-Bold", fixedSize: 19)).tracking(-0.3).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.5)
            .frame(maxWidth: max(0, width), alignment: .leading).fixedSize(horizontal: false, vertical: true)
    }
    private var grip: some View { Capsule().fill(.black.opacity(0.35)).frame(width: 4, height: 26) }
}

/// Priserna saknas: vad som är fel och en knapp, i samma mörka ruta som svaret.
struct LoadFailed: View {
    @Environment(AppModel.self) private var model
    @State private var loading = false
    var body: some View {
        Deep {
            Label("Elpriserna kunde inte hämtas", systemImage: "wifi.slash").rubrik(20, .headline).foregroundStyle(.white)
            Text("Kontrollera att du har nät. Appen försöker också igen av sig själv varje minut.").font(.subheadline).foregroundStyle(Color.djupSvag).fixedSize(horizontal: false, vertical: true)
            Button { loading = true; Task { await model.refresh(); loading = false } } label: {
                HStack(spacing: 8) { if loading { ProgressView().tint(.djup) }; Text(loading ? "Hämtar" : "Försök igen") }
            }
            .buttonStyle(MainButton(deep: true)).disabled(loading)
        }
    }
}

/// Medan priserna hämtas visas rutan i sin riktiga storlek, så att sidan inte hoppar när de kommer.
struct LoadingAnswer: View {
    var body: some View {
        Deep {
            HStack { Text("Hämtar elpriserna").font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag); Spacer(); ProgressView().tint(.white) }
            Text("00,00 kr").rubrik(58, .largeTitle).foregroundStyle(.white.opacity(0.5)).redacted(reason: .placeholder)
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.djupLinje).frame(height: 50)
            Text("Laddningen tar ca 3 h 56 min och kostar högst").font(.subheadline).foregroundStyle(Color.djupSvag.opacity(0.5)).redacted(reason: .placeholder)
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("Hämtar elpriserna")
    }
}

/// Den mörkgröna rutan med svaret.
struct Deep<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 14) { content }
            .frame(maxWidth: .infinity, alignment: .leading).padding(20)
            .background(Color.djup, in: .rect(cornerRadius: 22, style: .continuous))
    }
}
