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
            .task(id: model.month30.count) { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo(UserDefaults.standard.string(forKey: "till") ?? "manad", anchor: .bottom) } }
            #endif
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Ladda billigast")
            .refreshable { model.locate(quiet: true); await model.refresh() }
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
        let plan = Plan(car: car, settings: model.settings, prices: prices, now: now)
        let c = plan.charge, nowRun = plan.nowRun, best = plan.best, span = plan.span
        VStack(spacing: 14) {
            // Pågår en laddning visas den i stället för rådet.
            let active = model.charging.session
            if let active { ChargingCard(session: active) } else {
            // Först det man ställer in, sedan svaret.
            BatteryCard(kwh: car.kwh, hours: plan.hours / max(1, model.settings.to - model.settings.from), from: $model.settings.from, to: $model.settings.to)
            ReadyCard(plan: plan, now: now)
            if model.settings.contract != .hour {
                contractCard(plan, prices, now)
            } else { Card {
                if let best {
                    let when = span.map { Fmt.span($0, now: now) } ?? Fmt.run(best, now: now)
                    Text(plan.late ? "Börja ladda nu" : when == "nu" ? "Billigast att ladda nu" : "Billigast " + when.replacingOccurrences(of: "kl. ", with: "kl.\u{a0}"))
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
                    Text((c.full ? "Huset tar hela huvudsäkringen, även på natten. Kontrollera säkringen och uppvärmningen i inställningarna." : "Den tar ca \(Fmt.duration(c.hours))." + (c.fuseLimits ? " Huvudsäkringen räcker bara till \(Fmt.num(c.power)) kW." : "")) + (prices.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl. 13."))
                        .font(.subheadline).foregroundStyle(.secondary)
                    StartRow(charge: c, prices: prices, best: nil, now: now)
                }
            } }
            }
            SavedCard(now: now)
            let hourly = model.settings.contract == .hour
            ChartCard(slots: prices.slots, now: now, best: active != nil ? active.flatMap { during($0, prices) } : hourly ? best.map { $0.start...$0.end } : nil,
                      span: hourly && active == nil ? span.map { $0.start...$0.end } : nil,
                      fee: model.settings.houseTooHigh == nil ? c.fee?.times(prices.slots) ?? [] : [],
                      key: active == nil ? key(c, best, span, now) : [],
                      note: active != nil ? "Med moms, utan nätavgift och skatt. Din laddning är grön." : chartNote(c, prices, now, best, span))
            if model.settings.powerFee { PowerCard(car: car, plan: plan, prices: prices, now: now).id("effekt") }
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
    @ViewBuilder private func contractCard(_ plan: Plan, _ prices: Prices, _ now: Date) -> some View {
        let s = model.settings, c = plan.charge, name = s.contract == .fixed ? "Med ditt fasta pris" : "Med ditt månadspris"
        Card {
            Text(name).font(.title3.weight(.semibold)).foregroundStyle(Color.brand)
            if let price = s.contractPrice(model.month, prices: prices, now: now) {
                let cost = c.energy * price
                bigCost(cost, perMil: price * c.gridPerMil)
                Text("Elen kostar lika mycket när du än laddar."
                     + (s.contract == .month ? " Räknat på månadens snittpris hittills." : "") + (cheapest(plan, now).map { compare(cost - $0.cost) } ?? ""))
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
    /// Samma laddning med kvartspris, på den billigaste tiden.
    private func cheapest(_ plan: Plan, _ now: Date) -> Run? {
        var c = plan.charge
        c.flat = false
        return c.cheapest(plan.slots, now: now, deadline: plan.deadline, onlyNow: plan.late)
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
            out.append((started ? "Billigt till" : "Börja senast", last.replacingOccurrences(of: "kl. ", with: "")))
        }
        if let nowRun, nowRun.cost - best.cost > (span.map { max(5, $0.extra) } ?? 1) { out.append(("Laddar du nu", Fmt.kr(nowRun.cost))) }
        if c.fuseLimits { out.append(("Säkringen räcker till", "\(c.slowerByDay ? "högst " : "")\(Fmt.num(c.power)) kW")) }
        return out
    }

    /// Förklaringen under grafen: vad de gröna fälten och den orange randen betyder, med tider.
    private func key(_ c: Charge, _ best: Run?, _ span: Span?, _ now: Date) -> [ChartKey] {
        var out: [ChartKey] = []
        if let best, model.settings.contract == .hour {
            let from = best.start <= now.addingTimeInterval(1) ? now : best.start
            if span != nil || c.fee != nil { out.append(ChartKey(kind: .best, title: c.fee != nil ? "Billigast, med effektavgiften inräknad" : "Billigast", text: "kl.\u{a0}\(Day.clock(from))–\(Fmt.last(best, now: now))")) }
            if let span { out.append(ChartKey(kind: .span, title: "Nästan lika billigt", text: "kl.\u{a0}\(Day.clock(span.start))–\(Day.clock(span.end))")) }
        }
        if let fee = c.fee, model.settings.houseTooHigh == nil {
            let times = fee.times(model.prices?.slots ?? [])
            let price = fee.text.replacingOccurrences(of: #" \([^()]*\)$"#, with: "", options: .regularExpression)
            out.append(ChartKey(kind: .fee, title: "Effektavgift", text: times.isEmpty ? "ingen de här dagarna" : price + (times.contains { !$0.strong } ? ". Starkare färg är högre avgift" : "")))
        }
        return out
    }

    private func chartNote(_ c: Charge, _ prices: Prices, _ now: Date, _ best: Run?, _ span: Span?) -> String {
        var t = "Med moms, utan nätavgift och skatt."
        if model.settings.contract != .hour { return t + " Med \(model.settings.contract.name.lowercased()) påverkar det inte din kostnad." }
        if let span { t += " Laddar du när som helst under den gröna tiden blir det högst \(Fmt.extra(span.extra)) dyrare." }
        else if best != nil && c.fee == nil { t += " Den billigaste laddtiden är grön." }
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
