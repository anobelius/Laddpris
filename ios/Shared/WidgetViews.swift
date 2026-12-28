import SwiftUI
import WidgetKit

struct ChargeEntry: TimelineEntry {
    let date: Date
    var car: String?
    var advice: Advice?
    var note = ""
}

/// Storleken skickas in, så att appens testläge kan visa samma vyer som hemskärmen.
struct ChargeWidgetView: View {
    let entry: ChargeEntry
    let family: WidgetFamily

    private var when: String? {
        switch entry.advice {
        case let .timed(when, _): return when.replacingOccurrences(of: "om du börjar", with: "börja")
        case .flat: return "samma pris dygnet runt"
        default: return nil
        }
    }
    private var cost: String? {
        switch entry.advice {
        case let .timed(_, cost), let .flat(cost): return Fmt.kr(cost)
        default: return nil
        }
    }
    private var flat: Bool { if case .flat = entry.advice { return true } else { return false } }
    private var missing: String {
        if entry.car == nil { return "Öppna appen och välj bil och elområde." }
        if case let .missing(text) = entry.advice { return text }
        return "Elpriserna kunde inte hämtas."
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(when.map { (flat || $0.hasPrefix("börja") ? $0.prefix(1).uppercased() + $0.dropFirst() : "Ladda " + $0) } ?? "Öppna Elladda", systemImage: "bolt.fill")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Label(flat ? "Laddning" : "Billigast", systemImage: "bolt.fill").font(.headline).widgetAccentable()
                Text(when ?? missing).lineLimit(2).minimumScaleFactor(0.8)
                if let cost, let when, when.count < 22 { Text(cost).foregroundStyle(.secondary) }
            }
            .font(.caption).frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 4) {
                Label(entry.car ?? "Elladda", systemImage: "bolt.fill").font(.caption.weight(.semibold)).foregroundStyle(Color.brand).lineLimit(1)
                Spacer(minLength: 0)
                if let when {
                    Text(flat ? "Laddningen kostar" : "Billigast").font(.caption).foregroundStyle(.secondary)
                    Text(when).font(family == .systemSmall ? .subheadline.weight(.semibold) : .title3.weight(.semibold)).foregroundStyle(flat ? Color.primary : .cheapText).minimumScaleFactor(0.75).lineLimit(3)
                    Spacer(minLength: 0)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(cost ?? "").font(.system(.title3, design: .rounded).bold()).monospacedDigit()
                        Text(entry.note).font(.caption2).foregroundStyle(.secondary)
                    }
                    .lineLimit(1).minimumScaleFactor(0.7)
                } else {
                    Text(missing).font(.subheadline)
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct PriceEntry: TimelineEntry {
    let date: Date
    var area: Area?
    var prices: PriceHours?
}

struct PriceWidgetView: View {
    let entry: PriceEntry
    let family: WidgetFamily
    private var missing: String { entry.area == nil ? "Öppna appen och välj elområde." : "Elpriserna kunde inte hämtas." }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(entry.prices.map { "Elpris \(Fmt.ore($0.now))" } ?? "Öppna Elladda", systemImage: "chart.bar.fill")
        case .accessoryCircular:
            VStack(spacing: -1) {
                Text(entry.prices.map { Fmt.num($0.now, 0) } ?? "–").font(.title2.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.5).lineLimit(1).widgetAccentable()
                Text("öre").font(.caption2)
            }
            .accessibilityElement(children: .combine)
        case .accessoryRectangular:
            if let p = entry.prices {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Elpris \(Fmt.ore(p.now))").font(.headline).widgetAccentable()
                    bars(p)
                }
            } else { Text(missing).font(.caption) }
        default:
            VStack(alignment: .leading, spacing: 4) {
                Label("Elpris" + (entry.area.map { " " + $0.rawValue } ?? ""), systemImage: "chart.bar.fill").font(.caption.weight(.semibold)).foregroundStyle(Color.brand).lineLimit(1)
                if let p = entry.prices {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(Fmt.num(p.now, 0)).font(.system(.title, design: .rounded).bold()).monospacedDigit()
                        Text("öre/kWh").font(.caption2).foregroundStyle(.secondary)
                        if family != .systemSmall { Spacer(); Text(p.lowText).font(.caption).foregroundStyle(.secondary) }
                    }
                    .lineLimit(1).minimumScaleFactor(0.7)
                    bars(p)
                    if family == .systemSmall { Text(p.lowText).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7) }
                    else {
                        HStack {
                            Text(Day.clock(p.hours.first!.start))
                            Spacer()
                            Text(Day.clock(p.hours.last!.start.addingTimeInterval(3600)))
                        }
                        .font(.caption2).foregroundStyle(.secondary)
                    }
                } else {
                    Spacer(minLength: 0)
                    Text(missing).font(.subheadline)
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Lugna grå staplar med timmen just nu i svart eller vitt. Minuspriser ritas under nollinjen.
    private func bars(_ p: PriceHours) -> some View {
        let high = max(1, p.hours.map(\.ore).max() ?? 1), low = min(0, p.hours.map(\.ore).min() ?? 0)
        return GeometryReader { geo in
            let unit = geo.size.height / (high - low), zero = high * unit
            let step = geo.size.width / CGFloat(p.hours.count)
            ForEach(Array(p.hours.enumerated()), id: \.element.id) { i, h in
                let height = max(2, abs(h.ore) * unit)
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(h.start == p.current ? AnyShapeStyle(Color.brand) : AnyShapeStyle(.secondary.opacity(h.start < p.current ? 0.25 : 0.5)))
                    .frame(width: step * 0.72, height: height)
                    .offset(x: CGFloat(i) * step, y: h.ore >= 0 ? min(zero, geo.size.height) - height : zero)
            }
        }
        .frame(minHeight: 16)
        .accessibilityLabel(p.lowText)
    }
}
