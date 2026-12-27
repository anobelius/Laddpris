import SwiftUI
import WidgetKit

struct ChargeEntry: TimelineEntry {
    let date: Date
    var car: String?
    var when: String?
    var cost: String?
    var note: String?
    /// Månadspris eller fast pris: ingen tid är billigare än någon annan.
    var flat = false
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> ChargeEntry {
        ChargeEntry(date: .now, car: "Volvo EX30", when: "i natt kl. 01:00–06:45", cost: "44,50 kr", note: "20–80 %")
    }
    func getSnapshot(in context: Context, completion: @escaping (ChargeEntry) -> Void) {
        if context.isPreview { return completion(placeholder(in: context)) }
        Task { completion(await entries().first ?? ChargeEntry(date: .now)) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ChargeEntry>) -> Void) {
        Task {
            let list = await entries()
            // Priserna för i morgon kommer runt kl. 13. Gick de inte att hämta försöker vi igen om en halvtimme.
            completion(Timeline(entries: list, policy: .after(.now.addingTimeInterval(list.count > 1 ? 3 * 3600 : 1800))))
        }
    }

    /// En rad per kvart de närmaste timmarna, så att tiden stämmer även när widgeten inte har hämtats om.
    private func entries() async -> [ChargeEntry] {
        let s = Settings.load(), now = Date()
        guard let area = s.area, let car = s.chosenCar else { return [ChargeEntry(date: now)] }
        let loaded = try? await PriceService.load(area, now: now)
        guard let prices = loaded ?? PriceService.cached(area, now: now) else { return [ChargeEntry(date: now, car: car.name)] }
        if s.contract != .hour {
            let month = s.contract == .month ? await MonthFile.load(now: now) : nil
            guard let price = s.contractPrice(month, prices: prices, now: now) else {
                return [ChargeEntry(date: now, car: car.name, note: s.contract == .fixed ? "Fyll i ditt elpris i appen." : "Månadens snittpris kunde inte hämtas.")]
            }
            let c = Charge(car: car, settings: s, now: now)
            return [ChargeEntry(date: now, car: car.name, when: "samma pris dygnet runt", cost: Fmt.kr(c.energy * price), note: "\(Int(s.from))–\(Int(s.to)) %", flat: true)]
        }
        let next = now.ceiled(to: 900)
        return ([now] + (0..<16).map { next.addingTimeInterval(Double($0) * 900) }).map { t in
            let slots = prices.slots.filter { $0.end > t }, c = Charge(car: car, settings: s, now: t)
            guard let best = c.cheapest(slots, now: t) else {
                return ChargeEntry(date: t, car: car.name, note: prices.hasTomorrow ? "Priserna räcker inte hela laddningen" : "Nya priser runt kl. 13")
            }
            let when = c.span(slots, now: t, best: best).map { Fmt.span($0, now: t) } ?? Fmt.run(best, now: t)
            return ChargeEntry(date: t, car: car.name, when: when, cost: Fmt.kr(best.cost), note: "\(Int(s.from))–\(Int(s.to)) %")
        }
    }
}

struct ChargeWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: ChargeEntry

    var body: some View {
        Group {
            switch family {
            case .accessoryInline:
                Label(entry.when.map { (entry.flat ? "" : "Ladda ") + $0 } ?? "Öppna Elladda", systemImage: "bolt.fill")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Label(entry.flat ? "Laddning" : "Billigast", systemImage: "bolt.fill").font(.headline).widgetAccentable()
                    Text(entry.when ?? missing).lineLimit(2).minimumScaleFactor(0.8)
                    if let cost = entry.cost, entry.when.map({ $0.count < 22 }) ?? false { Text(cost).foregroundStyle(.secondary) }
                }
                .font(.caption).frame(maxWidth: .infinity, alignment: .leading)
            default:
                VStack(alignment: .leading, spacing: 4) {
                    Label(entry.car ?? "Elladda", systemImage: "bolt.fill").font(.caption.weight(.semibold)).foregroundStyle(Color.brand).lineLimit(1)
                    Spacer(minLength: 0)
                    if let when = entry.when {
                        Text(entry.flat ? "Laddningen kostar" : "Billigast").font(.caption).foregroundStyle(.secondary)
                        Text(when).font(family == .systemSmall ? .subheadline.weight(.semibold) : .title3.weight(.semibold)).minimumScaleFactor(0.75).lineLimit(3)
                        Spacer(minLength: 0)
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(entry.cost ?? "").font(.system(.title3, design: .rounded).bold()).monospacedDigit()
                            Text(entry.note ?? "").font(.caption2).foregroundStyle(.secondary)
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
        .containerBackground(Color(.secondarySystemGroupedBackground), for: .widget)
    }

    private var missing: String { entry.car == nil ? "Öppna appen och välj bil och elområde." : entry.note ?? "Elpriserna kunde inte hämtas." }
}

@main
struct ElladdaWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "nu.elladda.billigast", provider: Provider()) { ChargeWidgetView(entry: $0) }
            .configurationDisplayName("Billigast att ladda")
            .description("När det är billigast att ladda din bil, och vad det kostar.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}
