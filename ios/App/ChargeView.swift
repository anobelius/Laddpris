import SwiftUI

/// Första fliken: när och till vilket pris det är billigast att ladda din bil.
struct ChargeView: View {
    @Environment(AppModel.self) private var model
    @State private var choosingCar = false
    @State private var selected: Date?

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { scroll in ScrollView {
                VStack(spacing: 14) {
                    if model.settings.area == nil {
                        Card {
                            Text("Var laddar du?").font(.title3.bold())
                            Text("Elpriset skiljer sig mellan elområdena.").foregroundStyle(.secondary)
                            AreaPicker()
                        }
                    }
                    carCard
                    if let car = model.car, model.settings.area != nil {
                        if let prices = model.prices {
                            TimelineView(.everyMinute) { t in result(car, prices, now: t.date) }
                        } else if model.failed {
                            Card { LoadFailed() }
                        } else {
                            Card { ProgressView("Hämtar elpriserna").frame(maxWidth: .infinity, minHeight: 160) }
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            #if DEBUG
            .task(id: model.month30.count) { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo("manad", anchor: .bottom) } }
            #endif
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Ladda billigast")
            .refreshable { await model.refresh() }
            .sheet(isPresented: $choosingCar) {
                NavigationStack {
                    CarList { model.settings.car = $0.id; choosingCar = false }
                        .navigationTitle("Välj bil").navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Stäng") { choosingCar = false } } }
                }
            }
        }
    }

    private var carCard: some View {
        Button { choosingCar = true } label: {
            Card {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(model.car?.name ?? "Välj din elbil").font(.headline)
                        Text(model.car.map { "\(Fmt.num($0.kwh)) kWh" + ($0.detail().isEmpty ? "" : " · " + $0.detail()) } ?? "Så räknar vi ut vad laddningen kostar.")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    .multilineTextAlignment(.leading)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down").foregroundStyle(.tertiary).accessibilityHidden(true)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint("Välj en annan bil")
    }

    @ViewBuilder private func result(_ car: Car, _ prices: Prices, now: Date) -> some View {
        @Bindable var model = model
        let c = Charge(car: car, settings: model.settings, now: now)
        let slots = prices.slots.filter { $0.end > now }
        let nowRun = c.run(slots, at: now), best = c.cheapest(slots, now: now), span = c.span(slots, now: now, best: best)
        VStack(spacing: 14) {
            if model.settings.contract != .hour {
                contractCard(c, prices, now, best)
            } else { Card {
                if let best {
                    let when = span.map { Fmt.span($0, now: now) } ?? Fmt.run(best, now: now)
                    Text(when == "nu" ? "Billigast att ladda nu" : "Billigast " + when.replacingOccurrences(of: "kl. ", with: "kl.\u{a0}"))
                        .font(.title3.weight(.semibold)).foregroundStyle(Color.brand)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(Fmt.kr(best.cost)).font(.system(size: 46, weight: .bold, design: .rounded)).monospacedDigit()
                            .contentTransition(.numericText(value: best.cost)).minimumScaleFactor(0.6).lineLimit(1)
                        Text("ca \(Fmt.kr(best.cost / c.energy * c.gridPerMil)) per mil").font(.subheadline).foregroundStyle(.secondary)
                    }
                    .animation(.snappy, value: best.cost)
                    costNote
                    Text(details(c, best, span, nowRun, prices, now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")).font(.subheadline).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    ReminderRow(best: best, car: car, now: now)
                } else {
                    Text("Elpriserna räcker inte hela laddningen").font(.title3.weight(.semibold))
                    Text("Den tar ca \(Fmt.duration(c.hours))." + (prices.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl. 13."))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            } }
            if model.settings.powerFee { feeCard(c, prices, now, best) }
            Card {
                HStack {
                    Text("Batteri").font(.headline)
                    Spacer()
                    Text("\(Int(model.settings.from)) till \(Int(model.settings.to)) %").font(.headline).monospacedDigit()
                }
                BatteryRange(from: $model.settings.from, to: $model.settings.to)
            }
            Card {
                Text("Elpris").font(.headline)
                PriceChart(slots: prices.slots, now: now, marked: model.settings.contract != .hour ? nil : span.map { $0.start...$0.end } ?? best.map { $0.start...$0.end }, selected: $selected)
                    .frame(height: 190)
                Text("Öre/kWh med moms, utan nätavgift och skatt." + (model.settings.contract != .hour ? " Med \(model.settings.contract.name.lowercased()) påverkar det inte din kostnad." : best == nil ? "" : c.fee == nil ? " Den billigaste laddtiden är grön." : " Den gröna laddtiden tar hänsyn till effektavgiften."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            monthCard(c, prices, now).id("manad")
        }
    }

    /// Vad som ingår i beloppet. Avgifterna är nätavgift, energiskatt och påslag, och går att ändra i Inställningar.
    private var vatText: String { model.settings.fees > 0 ? "Med moms och avgifter" : "Med moms, utan avgifter" }
    private var costNote: some View { Text(vatText).font(.caption).foregroundStyle(.secondary).padding(.top, -6) }

    /// Månadspris och fast pris: samma pris dygnet runt.
    @ViewBuilder private func contractCard(_ c: Charge, _ prices: Prices, _ now: Date, _ best: Run?) -> some View {
        let s = model.settings, name = s.contract == .fixed ? "Med ditt fasta pris" : "Med ditt månadspris"
        Card {
            Text(name).font(.title3.weight(.semibold)).foregroundStyle(Color.brand)
            if let price = s.contractPrice(model.month, prices: prices, now: now) {
                let cost = c.energy * price
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(Fmt.kr(cost)).font(.system(size: 46, weight: .bold, design: .rounded)).monospacedDigit()
                        .contentTransition(.numericText(value: cost)).minimumScaleFactor(0.6).lineLimit(1)
                    Text("ca \(Fmt.kr(price * c.gridPerMil)) per mil").font(.subheadline).foregroundStyle(.secondary)
                }
                .animation(.snappy, value: cost)
                costNote
                Text("Laddningen tar ca \(Fmt.duration(c.hours)) med \(Fmt.num(c.power)) kW. Elen kostar lika mycket när du än laddar."
                     + (s.contract == .month ? " Räknat på månadens snittpris hittills." : "") + (best.map { compare(cost - $0.cost) } ?? ""))
                    .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            } else if s.contract == .fixed {
                Text("Fyll i ditt elpris, så räknar vi ut vad laddningen kostar.").foregroundStyle(.secondary)
                Button("Öppna inställningar") { model.tab = .settings }.font(.headline)
            } else {
                Text("Månadens snittpris kunde inte hämtas. Kontrollera att du har nät.").foregroundStyle(.secondary)
            }
        }
    }
    private func compare(_ diff: Double) -> String {
        abs(diff) < 0.5 ? " Med kvartspris hade det kostat ungefär lika mycket."
            : " Med kvartspris hade det kostat \(Fmt.kr(abs(diff))) \(diff > 0 ? "mindre" : "mer") på den billigaste tiden."
    }

    /// Ungefär vad laddningen kostar per månad med den egna körsträckan.
    @ViewBuilder private func monthCard(_ c: Charge, _ prices: Prices, _ now: Date) -> some View {
        let s = model.settings, kwh = s.mil * c.gridPerMil
        let price = s.contract == .hour ? MonthCost.smart(model.month30, kwhPerDay: kwh / 30, power: c.power).map { c.price($0) } : s.contractPrice(model.month, prices: prices, now: now)
        if let price {
            Card {
                Text("Per månad").font(.headline)
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("ca \(Fmt.num(kwh * price, 0))\u{a0}kr").font(.system(.title, design: .rounded).bold()).monospacedDigit()
                    Text("för \(Fmt.num(s.mil, 0)) mil").font(.subheadline).foregroundStyle(.secondary)
                }
                Text(monthText(s, kwh, c)).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button("Ändra körsträckan") { model.tab = .settings }.font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
            }
        }
    }
    private func monthText(_ s: Settings, _ kwh: Double, _ c: Charge) -> String {
        var t = "\(vatText). Räknat på \(Fmt.num(kwh, 0)) kWh" + (s.contract == .hour ? " och elpriserna de senaste \(model.month30.count) dygnen, om du laddar när det är billigast varje dygn." : " och ditt \(s.contract.name.lowercased()).")
        if s.powerFee { t += " Effektavgiften ingår inte." }
        if kwh > 720 * c.power { t += " Så mycket hinner bilen inte ladda på en månad med \(Fmt.num(c.power)) kW." }
        return t
    }

    /// Så mycket ökar laddningen månadens effektavgift.
    @ViewBuilder private func feeCard(_ c: Charge, _ prices: Prices, _ now: Date, _ best: Run?) -> some View {
        let s = model.settings
        Card {
            if let fee = PowerFee(s, now: now) {
                Text("Effektavgift" + (fee.name.isEmpty ? "" : " hos " + fee.name)).font(.headline)
                if fee.applies {
                    let evening = fee.increase(startingAt: 17, hours: c.hours, power: c.power)
                    // Innan nattens priser har kommit jämförs med kl. 22, som på sajten.
                    let run = prices.hasTomorrow ? best : nil
                    let good = run?.fee ?? fee.increase(startingAt: 22, hours: c.hours, power: c.power)
                    HStack(alignment: .top) {
                        feeColumn(fee.weekdays ? "Vardag från kl.\u{a0}17" : "Från kl.\u{a0}17", evening)
                        feeColumn(run == nil ? "Från kl.\u{a0}22" : "Rekommenderad tid", good)
                    }
                    if let run {
                        Text("Rekommenderad tid är \(Fmt.run(run, now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")).").font(.subheadline).foregroundStyle(.secondary)
                    }
                    Text("Avgiften tillkommer utöver laddkostnaden. Huset antas dra som mest 5 kW och på natten 1 kW. Pris: \(fee.text).")
                        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Ingen effektavgift april–oktober.").font(.subheadline).foregroundStyle(.secondary)
                }
            } else {
                Text("Effektavgift").font(.headline)
                if let n = Network.find(s.network) {
                    Text("\(n.namn) tar ingen effektavgift av villor med vanlig säkring, enligt uppgifter från december 2026.").font(.subheadline).foregroundStyle(.secondary)
                } else {
                    Text(s.network == Network.other ? "Fyll i priset per kW från elnätsfakturan." : "Välj ditt nätbolag, så räknar vi ut avgiften.").font(.subheadline).foregroundStyle(.secondary)
                    Button("Öppna inställningar") { model.tab = .settings }.font(.headline)
                }
            }
        }
    }
    private func feeColumn(_ title: String, _ kr: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text((kr >= 0.5 ? "+" : "") + Fmt.num(kr, 0) + "\u{a0}kr").font(.title2.weight(.semibold)).monospacedDigit()
            Text("per månad").font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

    private func details(_ c: Charge, _ best: Run, _ span: Span?, _ nowRun: Run?, _ prices: Prices, _ now: Date) -> String {
        var t = "Laddningen tar ca \(Fmt.duration(c.hours)) med \(Fmt.num(c.power)) kW."
        if let span {
            t += " Allra billigast \(best.start <= now.addingTimeInterval(1) ? "nu" : "kl. \(Day.clock(best.start))–\(Day.clock(Fmt.end(best.end, from: best.start)))"), annars högst \(Fmt.extra(span.extra)) dyrare."
            t += " Börja senast \(Fmt.until(span.latest, from: max(span.start, now), now: now))."
        }
        if let nowRun, nowRun.cost - best.cost > (span.map { max(5, $0.extra) } ?? 1) { t += " Laddar du nu kostar det \(Fmt.kr(nowRun.cost))." }
        if !prices.hasTomorrow { t += " Nattens priser kommer \(Day.hour(now) < 13 ? "runt kl. 13" : "snart")." }
        return t
    }
}
