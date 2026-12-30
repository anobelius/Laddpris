import SwiftUI

/// Första fliken: när och till vilket pris det är billigast att ladda din bil.
struct ChargeView: View {
    @Environment(AppModel.self) private var model
    @State private var sheet: CarSheet?
    private enum CarSheet: Identifiable { case change, add; var id: Self { self } }

    var body: some View {
        NavigationStack {
            ScrollViewReader { scroll in ScrollView {
                VStack(spacing: 14) {
                    header
                    CarHeader(change: { sheet = .change }, add: { sheet = .add })
                    if let car = model.car, model.settings.area != nil {
                        if let prices = model.prices {
                            TimelineView(.everyMinute) { t in result(car, prices, now: t.date) }
                        } else if model.failed { LoadFailed() } else { LoadingAnswer() }
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            #if DEBUG
            .task(id: model.month30.count) { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo(UserDefaults.standard.string(forKey: "till") ?? "avtal", anchor: .top) } }
            #endif
            }
            .page()
            .refreshable { model.locate(quiet: true); await model.refresh() }
            .sheet(item: $sheet) { kind in
                NavigationStack {
                    CarList {
                        if kind == .add { model.settings.add($0.id) } else { model.settings.choose($0.id) }
                        sheet = nil
                    }
                    .navigationTitle(kind == .add ? "Lägg till en bil" : "Välj bil").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Stäng") { sheet = nil } }
                        if kind == .change, model.settings.myCars.count > 1 {
                            ToolbarItem(placement: .destructiveAction) { Button("Ta bort bilen", role: .destructive) { sheet = nil; model.settings.removeCar() } }
                        }
                    }
                }
                .tint(.brand)
            }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            LogoMark(size: 26).foregroundStyle(Color.brand)
            Text("Elladda").rubrik(21, .title3).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            Spacer()
            Button { model.tab = .settings } label: {
                HStack(spacing: 5) {
                    Image(systemName: model.settings.autoArea ? "location.fill" : "mappin.and.ellipse").font(.caption.weight(.semibold))
                    Text(model.settings.area.map { "\($0.rawValue) \($0.city)" } ?? "Välj elområde").font(.subheadline.weight(.semibold))
                }
                .foregroundStyle(Color.brandDark).padding(.horizontal, 13).frame(height: 34).background(Color.brandSoft, in: .capsule)
                .frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityHint("Öppnar inställningarna")
        }
        .padding(.top, 4)
    }

    @ViewBuilder private func result(_ car: Car, _ prices: Prices, now: Date) -> some View {
        @Bindable var model = model
        let plan = Plan(car: car, settings: model.settings, prices: prices, now: now)
        let c = plan.charge, best = plan.best, span = plan.span
        VStack(spacing: 14) {
            // Pågår en laddning visas den i stället för rådet.
            let active = model.charging.session
            if let active { ChargingCard(session: active) } else {
                BatteryCard(kwh: car.kwh, hours: plan.hours / max(1, model.settings.to - model.settings.from), from: $model.settings.from, to: $model.settings.to,
                            ready: $model.settings.ready, late: plan.late && model.settings.ready != nil, readyText: plan.readyCost(now: now))
                AnswerCard(car: car, plan: plan, prices: prices, now: now)
                SettingsLine()
            }
            SavedCard(now: now)
            let hourly = model.settings.contract == .hour
            ChartCard(slots: prices.slots, now: now, best: active != nil ? active.flatMap { during($0, prices) } : hourly ? best.map { $0.start...$0.end } : nil,
                      span: hourly && active == nil ? span.map { $0.start...$0.end } : nil,
                      fee: model.settings.houseTooHigh == nil ? c.fee?.times(prices.slots) ?? [] : [],
                      key: active == nil ? key(c, best, span, now) : [],
                      note: active != nil ? "Öre/kWh med moms, utan nätavgift och skatt. Din laddning är markerad." : chartNote(c, prices, now, best, span))
            if model.settings.feeNetwork || model.settings.wrongNetwork != nil { PowerCard(car: car, plan: plan, prices: prices, now: now).id("effekt") }
            if model.settings.monthly { ContractCard(plan: plan, prices: prices, now: now).id("avtal") }
            MileCard(plan: plan, prices: prices, now: now).id("mil")
        }
    }

    /// Den del av laddningen som ryms i grafen.
    private func during(_ s: ChargeSession, _ prices: Prices) -> ClosedRange<Date>? {
        guard let a = prices.slots.first?.start, let b = prices.slots.last?.end, max(a, s.start) < min(b, s.end) else { return nil }
        return max(a, s.start)...min(b, s.end)
    }

    /// Förklaringen under grafen: vad fälten och den orange randen betyder, med tider.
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
        var t = "Öre/kWh med moms, utan nätavgift och skatt. Dra i grafen för att se priset."
        if model.settings.contract != .hour { return t + " Med \(model.settings.contract.name.lowercased()) påverkar det inte din kostnad." }
        if best != nil, !prices.hasTomorrow { t += " Nästa dygns priser kommer \(Day.hour(now) < 13 ? "runt kl.\u{a0}13" : "snart")." }
        return t
    }
}

/// Den valda bilen med bild. Ett tryck byter bil.
private struct CarHeader: View {
    @Environment(AppModel.self) private var model
    let change, add: () -> Void

    var body: some View {
        let cars = model.settings.myCars
        VStack(alignment: .leading, spacing: 8) {
            if cars.count > 1 {
                Segments(label: "Dina bilar", items: cars.map { ($0, model.settings.find($0)?.model ?? "Okänd bil") }, value: Binding { model.settings.car ?? "" } set: { model.settings.choose($0) })
            }
            Button(action: change) {
                HStack(spacing: 6) {
                    VStack(alignment: .leading, spacing: 3) {
                        if let car = model.car {
                            if !car.brand.isEmpty { Text(car.brand).font(.subheadline.weight(.medium)).foregroundStyle(Color.muted) }
                            Text(car.model).rubrik(23, .title2).foregroundStyle(Color.ink).lineLimit(3).minimumScaleFactor(0.8)
                            Text(["\(Fmt.num(car.kwh)) kWh", car.years()].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted)
                        } else {
                            Text("Vilken bil kör du?").rubrik(23, .title2).foregroundStyle(Color.ink)
                            Text("Välj bil, så räknar vi ut vad laddningen kostar.").font(.subheadline).foregroundStyle(Color.muted)
                        }
                    }
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                    VStack(spacing: 2) {
                        CarPicture(name: model.car?.bild).frame(width: 178)
                        if model.car?.bild != nil { Text("AI-genererad illustration").font(.system(size: 10)).foregroundStyle(Color.muted) }
                    }
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityHint("Välj en annan bil")
            HStack(spacing: 20) {
                Button(model.car == nil ? "Välj bil" : "Byt bil", action: change)
                if !cars.isEmpty, cars.count < Settings.maxCars { Button("Lägg till en bil", action: add) }
            }
            .buttonStyle(TextButton())
        }
        .padding(.horizontal, 4)
        .animation(.snappy, value: model.settings.car)
    }
}

/// Dina val på en rad, med en genväg till att ändra dem.
private struct SettingsLine: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        let s = model.settings
        Button { model.tab = .settings } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Räknat med").font(.footnote).foregroundStyle(Color.muted)
                    Text(([s.contract.name, "\(Fmt.num(s.kw))\u{a0}kW", s.network == Network.other ? "eget nätbolag" : Network.find(s.network)?.namn ?? "nätbolag ej valt", "\(Fmt.num(s.fees()))\u{a0}öre i avgifter", s.winter == .off ? "" : s.winter.name]).filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Text("Ändra").font(.subheadline.weight(.semibold)).foregroundStyle(Color.brandDark).padding(.horizontal, 14).frame(height: 36).background(Color.brandSoft, in: .capsule)
            }
            .padding(.horizontal, 20).padding(.vertical, 14).panel().contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityElement(children: .combine).accessibilityHint("Öppnar inställningarna")
    }
}

/// Priset är störst på skärmen.
struct BigCost: View {
    let cost: Double
    var body: some View {
        Text(Fmt.kr(cost)).rubrik(58, .largeTitle).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.5)
            .contentTransition(.numericText(value: cost)).animation(.snappy, value: Int(cost * 100))
    }
}
