import ActivityKit
import SwiftUI
import WidgetKit

@main
struct ElladdaWidgets: WidgetBundle {
    var body: some Widget {
        ElladdaWidget()
        PriceWidget()
        ChargeLive()
    }
}

/// Laddningen som pågår, på låsskärmen och i Dynamic Island.
struct ChargeLive: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ChargeAttributes.self) { c in
            LiveCard(charge: c.attributes, cost: c.state.cost, done: c.isStale).padding(16)
                .widgetURL(URL(string: "elladda://ladda"))
        } dynamicIsland: { c in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Label(c.isStale ? "Klar" : c.attributes.when, systemImage: "bolt.fill").font(.headline).monospacedDigit().padding(.leading, 4) }
                DynamicIslandExpandedRegion(.trailing) { Text(Fmt.kr(c.state.cost)).font(.system(.title3, design: .rounded).bold()).monospacedDigit().padding(.trailing, 4) }
                DynamicIslandExpandedRegion(.bottom) { LiveBar(charge: c.attributes, done: c.isStale).padding(.horizontal, 4) }
            } compactLeading: {
                Image(systemName: c.isStale ? "checkmark.circle.fill" : "bolt.fill").foregroundStyle(Color.cheap)
            } compactTrailing: {
                Text(c.isStale ? "Klar" : Day.clock(Fmt.end(c.attributes.end, from: c.attributes.start))).monospacedDigit()
            } minimal: {
                Image(systemName: c.isStale ? "checkmark.circle.fill" : "bolt.fill").foregroundStyle(Color.cheap)
            }
            .widgetURL(URL(string: "elladda://ladda"))
        }
    }
}

/// En rad per kvart de närmaste timmarna, så att widgeten stämmer även när den inte har hämtats om.
private func quarters(from now: Date, _ n: Int) -> [Date] {
    let next = now.ceiled(to: 900)
    return [now] + (0..<n).map { next.addingTimeInterval(Double($0) * 900) }
}
/// Priserna för i morgon kommer runt kl. 13. Gick de inte att hämta försöker vi igen om en halvtimme.
private func timeline<E: TimelineEntry>(_ list: [E]) -> Timeline<E> {
    Timeline(entries: list, policy: .after(.now.addingTimeInterval(list.count > 1 ? 3 * 3600 : 1800)))
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> ChargeEntry {
        ChargeEntry(date: .now, car: "Volvo EX30", advice: .timed(when: "i natt kl. 01:00–06:45", cost: 44.5), note: "20–80 %")
    }
    func getSnapshot(in context: Context, completion: @escaping (ChargeEntry) -> Void) {
        if context.isPreview { return completion(placeholder(in: context)) }
        Task { completion(await entries().first ?? ChargeEntry(date: .now)) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ChargeEntry>) -> Void) {
        Task { completion(timeline(await entries())) }
    }
    private func entries() async -> [ChargeEntry] {
        let s = Settings.load(), now = Date()
        guard let area = s.area, let car = s.chosenCar else { return [ChargeEntry(date: now)] }
        guard let prices = await PriceService.any(area, now: now) else { return [ChargeEntry(date: now, car: car.name)] }
        let month = s.contract == .month ? await MonthFile.load(now: now) : nil
        return quarters(from: now, 16).map {
            ChargeEntry(date: $0, car: car.name, advice: Advice(s, car: car, prices: prices, month: month, now: $0), note: "\(Int(s.from))–\(Int(s.to)) %")
        }
    }
}

struct ElladdaWidget: Widget {
    private struct Content: View {
        @Environment(\.widgetFamily) private var family
        let entry: ChargeEntry
        var body: some View { ChargeWidgetView(entry: entry, family: family).containerBackground(Color(.secondarySystemGroupedBackground), for: .widget) }
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "nu.elladda.billigast", provider: Provider()) { Content(entry: $0) }
            .configurationDisplayName("Billigast att ladda")
            .description("När det är billigast att ladda din bil, och vad det kostar.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

struct PriceProvider: TimelineProvider {
    func placeholder(in context: Context) -> PriceEntry {
        let day = Day.start(.now)
        let slots = (0..<48).map { i -> Slot in
            let t = day.addingTimeInterval(Double(i) * 3600)
            return Slot(start: t, end: t.addingTimeInterval(3600), spot: 0.4 - 0.25 * cos(Double(i - 3) / 12 * .pi))
        }
        return PriceEntry(date: .now, area: .SE3, prices: PriceHours(Prices(area: .SE3, slots: slots, day: day, hasTomorrow: true, fetched: .now), now: .now))
    }
    func getSnapshot(in context: Context, completion: @escaping (PriceEntry) -> Void) {
        if context.isPreview { return completion(placeholder(in: context)) }
        Task { completion(await entries().first ?? PriceEntry(date: .now)) }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<PriceEntry>) -> Void) {
        Task { completion(timeline(await entries())) }
    }
    private func entries() async -> [PriceEntry] {
        let now = Date()
        guard let area = Settings.load().area else { return [PriceEntry(date: now)] }
        guard let prices = await PriceService.any(area, now: now) else { return [PriceEntry(date: now, area: area)] }
        return quarters(from: now, 24).map { PriceEntry(date: $0, area: area, prices: PriceHours(prices, now: $0)) }
    }
}

struct PriceWidget: Widget {
    private struct Content: View {
        @Environment(\.widgetFamily) private var family
        let entry: PriceEntry
        var body: some View { PriceWidgetView(entry: entry, family: family).containerBackground(Color(.secondarySystemGroupedBackground), for: .widget) }
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "nu.elladda.elpris", provider: PriceProvider()) { Content(entry: $0) }
            .configurationDisplayName("Elpris just nu")
            .description("Elpriset i ditt elområde och hur det ändras timme för timme.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}
