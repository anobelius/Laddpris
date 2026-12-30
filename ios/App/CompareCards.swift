import SwiftUI

/// "Lönar sig kvartspris för dig?": vad månadens laddning kostar med olika elavtal.
struct ContractCard: View {
    @Environment(AppModel.self) private var model
    let plan: Plan
    let prices: Prices
    let now: Date

    var body: some View {
        let s = model.settings
        if let x = ContractComparison(s, charge: plan.charge, month30: model.month30, prices: prices, now: now) {
            let most = max(1, x.rows.compactMap(\.month).max() ?? 1)
            Card {
                CardTitle(s.contract == .hour ? "Din laddning per månad" : "Lönar sig kvartspris för dig?")
                if let d = x.saving {
                    let same = abs(d.kr) < 0.5
                    (Text(same ? "Ungefär samma kostnad" : "Ca \(Fmt.num(abs(d.kr), 0))\u{a0}kr \(d.kr > 0 ? "billigare" : "dyrare")").foregroundStyle(d.kr < 0 && !same ? Color.ink : .brand)
                        + Text(" i månaden med kvartspris och smart laddning, jämfört med \(d.than).").foregroundStyle(Color.ink))
                        .rubrik(19, .title3, bold: false).fixedSize(horizontal: false, vertical: true)
                }
                VStack(spacing: 0) {
                    ForEach(x.rows) { r in
                        if r.id != .hour { Divider().overlay(Color.line) }
                        CompareRow(title: r.id == .hour ? "Kvartspris, smart laddning" : r.id == .month ? "Rörligt månadspris" : "Fast pris",
                                   value: r.month.map { "\(Fmt.num($0, 0))\u{a0}kr" } ?? "–",
                                   text: r.text + (r.price.map { " · \(Fmt.num(($0 + r.fee) * 100, 0))\u{a0}öre/kWh med avgifter" } ?? ""),
                                   part: r.month.map { $0 / most }, best: r.cheapest, tags: (r.mine ? ["Ditt avtal"] : []) + (r.cheapest ? ["Billigast"] : []))
                    }
                }
                .padding(.vertical, -4)
                if x.tooMuch { Text("Så mycket hinner bilen inte ladda på en månad med \(Fmt.num(plan.charge.power))\u{a0}kW, så beloppen är teoretiska.").note() }
                More(title: "Så räknar vi") {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Räknat på \(Fmt.num(s.monthMil, 0)) mil och \(Fmt.num(x.kwh, 0)) kWh i månaden, med moms, nätavgift, energiskatt och påslag. \(x.days > 0 ? "Elpriserna är från de senaste \(x.days) dygnen." : "Elpriserna är dagens, tills de senaste 30 dygnen har hämtats.")\(x.perDay < 24 ? " Smart laddning betyder att bilen laddar under dygnets billigaste kvartar, ca \(Fmt.duration(x.perDay)) per dygn." : "") Fasta månadsavgifter\(plan.charge.fee == nil ? "" : " och effektavgiften") ingår inte.").note()
                        HStack(spacing: 20) {
                            Button("Ändra körsträckan") { model.tab = .settings }.buttonStyle(TextButton())
                            Link("Om elavtal", destination: Site.url("elavtal-elbil")).buttonStyle(TextButton())
                        }
                    }
                }
                .padding(.bottom, -10)
            }
        }
    }
}

/// "Vad kostar en mil?": elbilen mot en bensin- och en dieselbil.
struct MileCard: View {
    @Environment(AppModel.self) private var model
    @FocusState private var editing: String?
    let plan: Plan
    let prices: Prices
    let now: Date

    var body: some View {
        @Bindable var model = model
        let s = model.settings
        let x = MileCost(s, charge: plan.charge, best: plan.best, nowRun: plan.nowRun, month30: model.month30, month: model.month, prices: prices, now: now)
        let most = max(0.01, x.rows.map(\.perMil).max() ?? 0.01), low = x.rows.map(\.perMil).min()
        Card {
            CardTitle("Vad kostar en mil?")
            if let y = x.year {
                let a = Fmt.num(y.lowerBound, 0), b = Fmt.num(y.upperBound, 0)
                (Text("Spara ca ") + Text(a == b ? "\(b)\u{a0}kr" : "\(a)–\(b)\u{a0}kr").foregroundStyle(Color.brand) + Text(" om året med elbil."))
                    .rubrik(19, .title3, bold: false).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
            }
            VStack(spacing: 0) {
                ForEach(x.rows) { r in
                    if r.id != x.rows.first?.id { Divider().overlay(Color.line) }
                    CompareRow(title: r.title, value: Fmt.kr(r.perMil), text: r.text, part: r.perMil / most, best: r.perMil == low)
                }
            }
            .padding(.vertical, -4)
            More(title: "Ändra bensin och diesel") {
                VStack(spacing: 12) {
                    field("Bensinpris", "kr/l", 0...50, $model.settings.petrol)
                    field("Bensinbil förbrukar", "l/mil", 0.1...3, $model.settings.petrolUse)
                    field("Dieselpris", "kr/l", 0...50, $model.settings.diesel)
                    field("Dieselbil förbrukar", "l/mil", 0.1...3, $model.settings.dieselUse)
                }
                .padding(.vertical, 6)
            }
            .padding(.bottom, -14)
            More(title: "Så räknar vi") {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Bara drivmedel, inte skatt, försäkring eller service.\(x.year == nil ? "" : " Året är räknat på \(Fmt.num(s.monthMil * 12, 0)) mil och \(s.contract == .fixed ? "ditt fasta pris" : "snittpriset i \(s.area?.rawValue ?? "ditt elområde") de senaste 365 dagarna")\(x.yearPrice.map { ", \(Fmt.ore($0 * 100))/kWh plus avgifter" } ?? ""), utan vinterpåslag.")\(plan.charge.fee == nil ? "" : " Effektavgiften ingår inte.")").note()
                    Link("Hela jämförelsen", destination: Site.url("elbil-eller-bensinbil")).buttonStyle(TextButton())
                }
            }
            .padding(.bottom, -10)
        }
        .toolbar { ToolbarItemGroup(placement: .keyboard) { if editing != nil { Spacer(); Button("Klar") { editing = nil } } } }
    }
    private func field(_ title: String, _ unit: String, _ limit: ClosedRange<Double>, _ value: Binding<Double>) -> some View {
        NumberRow(title: title, unit: unit, hint: Fmt.num(value.wrappedValue, 2), limit: limit, value: Binding { value.wrappedValue } set: { if let v = $0 { value.wrappedValue = v } }, editing: $editing)
    }
}
