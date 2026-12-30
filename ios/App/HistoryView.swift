import Charts
import SwiftUI

private let months = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"]
private func monthName(_ d: Date) -> String { months[Day.calendar.component(.month, from: d) - 1] }

/// Genvägen till historiken på fliken Elpris: månadens snitt mot samma månad i fjol.
struct HistoryCard: View {
    let file: MonthFile
    let area: Area
    let open: () -> Void
    var body: some View {
        let now = Date(), all = MonthFile.grouped(file.daily(area, now: now), by: .month)
        if let this = all.last {
            let before = all.dropLast(12).last
            Button(action: open) {
                Card(vertical: 18) {
                    HStack {
                        CardTitle("Elprishistorik")
                        Spacer()
                        Image(systemName: "chevron.right").font(.subheadline.weight(.bold)).foregroundStyle(Color.brand).accessibilityHidden(true)
                    }
                    Text("Snittet i \(monthName(this.id)) är \(Fmt.ore(this.ore)) hittills\(before.map { ", \($0.ore.rounded() == this.ore.rounded() ? "samma som" : "mot \(Fmt.ore($0.ore)) hela") \(monthName($0.id)) \(String(Day.year($0.id)))" } ?? "").")
                        .font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    HistoryBars(periods: Array(all.suffix(12)), unit: .month, selected: .constant(nil)).frame(height: 96).allowsHitTesting(false)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityElement(children: .combine).accessibilityAddTraits(.isButton)
        }
    }
}

/// Elpriset per dag, månad och år sedan 2022, samma uppgifter som på sajten.
struct HistoryView: View {
    @Environment(AppModel.self) private var model
    @State private var range = Range.months
    @State private var selected: Date?
    @State private var area: Area?
    private enum Range { case days, months, years }

    var body: some View {
        let area = area ?? model.settings.area ?? .SE3
        ScrollView {
            VStack(spacing: 14) {
                PageTitle(title: "Elprishistorik")
                Segments(label: "Elområde", items: Area.allCases.map { ($0, $0.rawValue) }, value: Binding { area } set: { self.area = $0; selected = nil }).panel(17)
                if let file = model.month { content(file, area) }
                else {
                    Card { Text("Historiken kunde inte hämtas").rubrik(20, .headline); Text("Kontrollera att du har nät och försök igen.").font(.subheadline).foregroundStyle(Color.muted)
                        Button("Försök igen") { Task { await model.refresh() } }.buttonStyle(QuietButton()) }
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        .background(Color.bg)
        .navigationTitle("Elprishistorik").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .principal) { Text("") } }
    }

    @ViewBuilder private func content(_ file: MonthFile, _ area: Area) -> some View {
        let now = Date(), days = file.daily(area, now: now)
        let list = range == .days ? Array(days.suffix(30)) : range == .months ? Array(MonthFile.grouped(days, by: .month).suffix(24)) : MonthFile.grouped(days, by: .year)
        let unit: Calendar.Component = range == .days ? .day : range == .months ? .month : .year
        let pick = selected.flatMap { d in list.first { Day.calendar.isDate($0.id, equalTo: d, toGranularity: unit) } }
        Card {
            Segments(label: "Period", items: [(Range.days, "30 dagar"), (.months, "24 månader"), (.years, "Per år")], value: $range)
            if let p = pick ?? list.last {
                VStack(alignment: .leading, spacing: 0) {
                    Text(name(p.id, unit).capitalizedFirst + (pick == nil && unit != .day ? " hittills" : "")).font(.subheadline).foregroundStyle(Color.muted)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(Fmt.num(p.ore, 0)).rubrik(36, .largeTitle).foregroundStyle(Color.ink)
                        Text("öre/kWh i snitt").font(.subheadline).foregroundStyle(Color.muted)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            HistoryBars(periods: list, unit: unit, selected: $selected).frame(height: 210)
            if let low = list.min(by: { $0.ore < $1.ore }), let high = list.max(by: { $0.ore < $1.ore }), list.count > 1 {
                HStack(alignment: .top, spacing: 0) {
                    Stat(title: "Lägst", value: Fmt.num(low.ore, 0), unit: "öre", detail: name(low.id, unit), color: .cheapText)
                    Stat(title: "Högst", value: Fmt.num(high.ore, 0), unit: "öre", detail: name(high.id, unit), color: .dearText)
                }
            }
        }
        .onChange(of: range) { selected = nil }
        Card(vertical: 16, spacing: 0) {
            CardTitle(range == .days ? "Dag för dag" : range == .months ? "Månad för månad" : "År för år").padding(.bottom, 6)
            ForEach(list.reversed()) { p in
                if p.id != list.last?.id { Divider().overlay(Color.line) }
                HStack {
                    Text(name(p.id, unit).capitalizedFirst).foregroundStyle(Color.ink)
                    Spacer()
                    Text(Fmt.ore(p.ore)).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.ink)
                }
                .font(.subheadline).padding(.vertical, 11).accessibilityElement(children: .combine)
            }
        }
        Text("Snittpris med moms, utan nätavgift, energiskatt och påslag. Dygnen vägs lika.").note().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20)
    }
    private func name(_ d: Date, _ unit: Calendar.Component) -> String {
        let y = String(Day.year(d))
        return unit == .year ? y : unit == .month ? "\(monthName(d)) \(y)" : "\(Day.calendar.component(.day, from: d)) \(monthName(d))"
    }
}

/// Lugna staplar. Den som är vald, eller den senaste, är markerad.
private struct HistoryBars: View {
    let periods: [MonthFile.Period]
    let unit: Calendar.Component
    @Binding var selected: Date?
    var body: some View {
        let mark = selected.flatMap { d in periods.first { Day.calendar.isDate($0.id, equalTo: d, toGranularity: unit) } } ?? periods.last
        let every = unit == .day ? 7 : unit == .month && periods.count > 12 ? 4 : unit == .month ? 3 : 1
        Chart(periods) { p in
            BarMark(x: .value("Period", p.id, unit: unit, calendar: Day.calendar), y: .value("Öre", p.ore), width: .ratio(0.72))
                .foregroundStyle(p.id == mark?.id ? Color.brand : Color.track).cornerRadius(3)
        }
        .chartXAxis {
            AxisMarks(values: periods.enumerated().filter { (periods.count - 1 - $0.offset) % every == 0 }.map(\.element.id)) { v in
                AxisValueLabel(centered: false, collisionResolution: .greedy) {
                    if let d = v.as(Date.self) { Text(unit == .year ? String(Day.year(d)) : unit == .month ? "\(monthName(d)) \(String(Day.year(d) % 100))" : "\(Day.calendar.component(.day, from: d)) \(monthName(d))").foregroundStyle(Color.muted) }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { v in
                AxisGridLine().foregroundStyle(Color.line)
                AxisValueLabel { if let d = v.as(Double.self) { Text(Fmt.num(d, 0)).foregroundStyle(Color.muted) } }
            }
        }
        // Taket ligger strax över den högsta stapeln, så att halva grafen inte blir tom.
        .chartYScale(domain: min(0, periods.map(\.ore).min() ?? 0)...max(10, (periods.map(\.ore).max() ?? 10) * 1.06))
        .chartXSelection(value: $selected)
        .environment(\.timeZone, Day.calendar.timeZone).environment(\.calendar, Day.calendar)
        .accessibilityLabel("Elpris i öre per kilowattimme")
    }
}
