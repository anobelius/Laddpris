import SwiftUI

/// Första fliken: när och till vilket pris det är billigast att ladda din bil.
struct ChargeView: View {
    @Environment(AppModel.self) private var model
    @State private var sheet: CarSheet?
    private enum CarSheet: Identifiable { case change, add; var id: Self { self } }

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { scroll in ScrollView {
                VStack(spacing: 14) {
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
            .sheet(item: $sheet) { kind in
                NavigationStack {
                    CarList {
                        if kind == .add { model.settings.add($0.id) } else { model.settings.choose($0.id) }
                        sheet = nil
                    }
                    .navigationTitle(kind == .add ? "Lägg till en bil" : "Välj bil").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        if kind == .change { ToolbarItem(placement: .principal) { CarHeading().font(.headline) } }
                        ToolbarItem(placement: .cancellationAction) { Button("Stäng") { sheet = nil } }
                        if kind == .change, model.settings.myCars.count > 1 {
                            ToolbarItem(placement: .destructiveAction) { Button("Ta bort bilen", role: .destructive) { sheet = nil; model.settings.removeCar() } }
                        }
                    }
                }
            }
        }
    }

    private var carCard: some View {
        let cars = model.settings.myCars
        return Card(vertical: 14) {
            if cars.count > 1 { carPicker(cars) }
            HStack(spacing: 12) {
                Button { sheet = .change } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(model.car?.name ?? "Välj din elbil").font(.headline)
                            Text(model.car.map { "\(Fmt.num($0.kwh)) kWh" + ($0.detail().isEmpty ? "" : " · " + $0.detail()) } ?? "Så räknar vi ut vad laddningen kostar.")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        .multilineTextAlignment(.leading)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.up.chevron.down").foregroundStyle(.tertiary).accessibilityHidden(true)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Välj en annan bil")
                if !cars.isEmpty, cars.count < Settings.maxCars {
                    Button { sheet = .add } label: {
                        Image(systemName: "plus").font(.headline).frame(width: 44, height: 44).background(Color(.tertiarySystemFill), in: .circle)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Lägg till en bil")
                }
            }
        }
    }

    /// Byt mellan sparade bilar med ett tryck.
    private func carPicker(_ cars: [String]) -> some View {
        HStack(spacing: 8) {
            ForEach(cars, id: \.self) { id in
                let on = id == model.settings.car, name = model.settings.find(id)?.name ?? "Okänd bil"
                Button { model.settings.choose(id) } label: {
                    Text(name).font(.subheadline.weight(.semibold)).lineLimit(2).minimumScaleFactor(0.75).multilineTextAlignment(.center)
                        .padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 48)
                        .foregroundStyle(on ? Color.white : .primary)
                        .background(on ? Color.choice : Color(.tertiarySystemFill), in: .rect(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: model.settings.car)
    }

    @ViewBuilder private func result(_ car: Car, _ prices: Prices, now: Date) -> some View {
        @Bindable var model = model
        let c = Charge(car: car, settings: model.settings, now: now)
        let slots = prices.slots.filter { $0.end > now }
        let nowRun = c.run(slots, at: now), best = c.cheapest(slots, now: now), span = c.span(slots, now: now, best: best)
        VStack(spacing: 14) {
            // Pågår en laddning visas den i stället för rådet.
            let active = model.charging.session
            if let active { ChargingCard(session: active) } else {
            // Först det man ställer in, sedan svaret.
            BatteryCard(kwh: car.kwh, hours: c.hours / max(1, model.settings.to - model.settings.from), from: $model.settings.from, to: $model.settings.to)
            if model.settings.contract != .hour {
                contractCard(c, prices, now, best)
            } else { Card {
                if let best {
                    let when = span.map { Fmt.span($0, now: now) } ?? Fmt.run(best, now: now)
                    Text(when == "nu" ? "Billigast att ladda nu" : "Billigast " + when.replacingOccurrences(of: "kl. ", with: "kl.\u{a0}"))
                        .font(.title3.weight(.semibold)).foregroundStyle(Color.cheapText)
                        .fixedSize(horizontal: false, vertical: true)
                    bigCost(best.cost, perMil: best.cost / c.energy * c.gridPerMil)
                    let details = rows(c, best, span, nowRun, now)
                    if !details.isEmpty { Rows(rows: details) }
                    // Utan knapp och påminnelse ska raden inte lämna ett tomrum.
                    if best.start.timeIntervalSince(now) > 60 || (model.reminder.date ?? .distantPast) > now { ReminderRow(best: best, car: car, now: now) }
                    StartRow(charge: c, prices: prices, best: best, now: now)
                } else {
                    Text("Elpriserna räcker inte hela laddningen").font(.title3.weight(.semibold))
                    Text("Den tar ca \(Fmt.duration(c.hours))." + (c.fuseLimits ? " Huvudsäkringen räcker bara till \(Fmt.num(c.power)) kW." : "") + (prices.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl. 13."))
                        .font(.subheadline).foregroundStyle(.secondary)
                    StartRow(charge: c, prices: prices, best: nil, now: now)
                }
            } }
            }
            SavedCard(now: now)
            let hourly = model.settings.contract == .hour
            ChartCard(slots: prices.slots, now: now, best: active != nil ? active.flatMap { during($0, prices) } : hourly ? best.map { $0.start...$0.end } : nil,
                      span: hourly && active == nil ? span.map { $0.start...$0.end } : nil,
                      note: active != nil ? "Med moms, utan nätavgift och skatt. Din laddning är grön." : chartNote(c, prices, now, best, span))
            if model.settings.powerFee { feeCard(c, prices, now, best) }
            if model.settings.monthly { monthCard(c, prices, now).id("manad") }
        }
    }

    /// Den del av laddningen som ryms i grafen.
    private func during(_ s: ChargeSession, _ prices: Prices) -> ClosedRange<Date>? {
        guard let a = prices.slots.first?.start, let b = prices.slots.last?.end, max(a, s.start) < min(b, s.end) else { return nil }
        return max(a, s.start)...min(b, s.end)
    }

    /// Vad som ingår i beloppet. Avgifterna är nätavgift, energiskatt och påslag, och går att ändra i Inställningar.
    private var vatText: String { model.settings.fees > 0 ? "Med moms och avgifter" : "Med moms, utan avgifter" }

    /// Priset är störst på skärmen. Siffran läses först, så "kr" är mindre och grått.
    private func bigCost(_ cost: Double, perMil: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Fmt.kr(cost).replacingOccurrences(of: "\u{a0}kr", with: "")).font(.system(size: 66, weight: .bold, design: .rounded)).monospacedDigit()
                    .contentTransition(.numericText(value: cost))
                Text("kr").font(.system(size: 30, weight: .semibold, design: .rounded)).foregroundStyle(.secondary)
            }
            .minimumScaleFactor(0.5).lineLimit(1)
            .accessibilityElement(children: .combine)
            Text("ca \(Fmt.kr(perMil)) per mil · \(vatText.prefix(1).lowercased() + vatText.dropFirst())").font(.footnote).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, -6)
        .animation(.snappy, value: cost)
    }

    /// Månadspris och fast pris: samma pris dygnet runt.
    @ViewBuilder private func contractCard(_ c: Charge, _ prices: Prices, _ now: Date, _ best: Run?) -> some View {
        let s = model.settings, name = s.contract == .fixed ? "Med ditt fasta pris" : "Med ditt månadspris"
        Card {
            Text(name).font(.title3.weight(.semibold)).foregroundStyle(Color.brand)
            if let price = s.contractPrice(model.month, prices: prices, now: now) {
                let cost = c.energy * price
                bigCost(cost, perMil: price * c.gridPerMil)
                Text("Elen kostar lika mycket när du än laddar."
                     + (s.contract == .month ? " Räknat på månadens snittpris hittills." : "") + (best.map { compare(cost - $0.cost) } ?? ""))
                    .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                StartRow(charge: c, prices: prices, best: nil, now: now)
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
                    Text("ca \(Fmt.num(kwh * price, 0))\u{a0}kr").font(.system(size: 42, weight: .bold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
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
            if let wrong = s.wrongNetwork {
                Text("Effektavgift").font(.headline)
                Text(wrong + " Så länge räknar vi utan effektavgift.").font(.subheadline).fixedSize(horizontal: false, vertical: true)
                Button("Öppna inställningar") { model.tab = .settings }.font(.headline)
            } else if let fee = c.fee ?? PowerFee(s, now: now) {
                Text("Effektavgift" + (fee.name.isEmpty ? "" : " hos " + fee.name)).font(.headline)
                if fee.applies && c.fee == nil {
                    Text("Med 0 mil i månaden blir det ingen effektavgift för laddningen.").font(.subheadline).foregroundStyle(.secondary)
                } else if fee.applies {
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
                    if fee.few {
                        Text("Med din körsträcka blir det \(c.passes < 0.95 ? "mindre än en laddning" : "ca \(Fmt.num(c.passes, c.passes < 9.5 ? 1 : 0)) laddningar") i månaden, så bara en del av höjningen räknas. Laddar du oftare men kortare kan avgiften bli högre.\(fee.peaks > 1 && !fee.sameDay ? " Ett laddpass över midnatt kan höja toppen två dygn, och då räknas båda." : "")")
                            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Text("Avgiften tillkommer utöver laddkostnaden. Huset antas dra som mest 5 kW och på natten 1 kW.\(s.fuse.map { " Huvudsäkringen på \(Int($0)) A klarar ca \(Fmt.num(fee.cap)) kW till hus och bil." + (c.fuseLimits ? " Bilen får då högst \(Fmt.num(c.power)) kW, och laddboxen behöver lastbalansering." : "") } ?? "") Pris: \(fee.text).\(fee.next.first.map { $0.text == fee.text ? "" : " Nästa månad: \($0.text)." } ?? "")\(fee.sameDay ? " Prislistan säger inte att timmarna måste vara från olika dygn, så flera timmar från samma laddning räknas." : "")\(fee.name.isEmpty ? " Det är en förenklad uppskattning med samma pris hela dygnet och månadens högsta timme." : "")")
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
            Text((kr >= 0.5 ? "+" : "") + Fmt.num(kr, 0) + "\u{a0}kr").font(.system(size: 32, weight: .bold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
            Text("per månad").font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

    /// Det viktigaste på korta rader. Kostnaden för att ladda nu visas bara när det blir märkbart dyrare.
    private func rows(_ c: Charge, _ best: Run, _ span: Span?, _ nowRun: Run?, _ now: Date) -> [(String, String)] {
        var out: [(String, String)] = []
        if let span {
            let from = best.start <= now.addingTimeInterval(1) ? "nu" : Day.clock(best.start)
            // "imorgon 13:00–16:56": dagen sägs när klockslaget annars kan misstas för idag.
            let word = Day.word(best.start, now: now), day = from == "nu" || Day.same(best.start, now) || word == "i natt" ? "" : word + " "
            out.append(("Allra billigast", day + from + (from == "nu" ? " till " : "–") + Fmt.last(best, now: now)))
            // Pågår den billiga tiden står senaste starten redan i rubriken.
            let started = span.start <= now.addingTimeInterval(1), last = Fmt.until(started ? span.end : span.latest, from: max(span.start, now), now: now)
            out.append((started ? "Klar senast" : "Börja senast", last.replacingOccurrences(of: "kl. ", with: "")))
        }
        if let nowRun, nowRun.cost - best.cost > (span.map { max(5, $0.extra) } ?? 1) { out.append(("Laddar du nu", Fmt.kr(nowRun.cost))) }
        if c.fuseLimits { out.append(("Säkringen räcker till", "\(Fmt.num(c.power)) kW")) }
        return out
    }

    private func chartNote(_ c: Charge, _ prices: Prices, _ now: Date, _ best: Run?, _ span: Span?) -> String {
        var t = "Med moms, utan nätavgift och skatt."
        if model.settings.contract != .hour { return t + " Med \(model.settings.contract.name.lowercased()) påverkar det inte din kostnad." }
        if let span { t += " Laddar du när som helst under den gröna tiden blir det högst \(Fmt.extra(span.extra)) dyrare. Den allra billigaste har starkast grön bakgrund." }
        else if best != nil { t += " Den billigaste laddtiden är grön." }
        if best != nil, c.fee != nil { t += " Den tar hänsyn till effektavgiften." }
        if best != nil, !prices.hasTomorrow { t += " Nästa dygns priser kommer \(Day.hour(now) < 13 ? "runt kl.\u{a0}13" : "snart")." }
        return t
    }
}

/// Korta rader med en rubrik till vänster och svaret till höger.
struct Rows: View {
    let rows: [(String, String)]
    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows, id: \.0) { title, value in
                Divider()
                HStack(alignment: .firstTextBaseline) {
                    Text(title).foregroundStyle(.secondary)
                    Spacer(minLength: 12)
                    Text(value).font(.system(.body, design: .rounded).weight(.bold)).monospacedDigit().multilineTextAlignment(.trailing)
                }
                .font(.subheadline).padding(.vertical, 8)
                .accessibilityElement(children: .combine)
            }
        }
    }
}
