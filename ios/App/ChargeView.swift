import SwiftUI

/// Första fliken: när och till vilket pris det är billigast att ladda din bil.
struct ChargeView: View {
    @Environment(AppModel.self) private var model
    @State private var choosingCar = false
    @State private var selected: Date?

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollView {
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
        let c = Charge(car: car, settings: model.settings)
        let slots = prices.slots.filter { $0.end > now }
        let nowRun = c.run(slots, at: now), best = c.cheapest(slots, now: now), span = c.span(slots, now: now, best: best)
        VStack(spacing: 14) {
            Card {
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
                    Text(details(c, best, span, nowRun, prices, now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")).font(.subheadline).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Elpriserna räcker inte hela laddningen").font(.title3.weight(.semibold))
                    Text("Den tar ca \(Fmt.duration(c.hours))." + (prices.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl. 13."))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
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
                PriceChart(slots: prices.slots, now: now, marked: span.map { $0.start...$0.end } ?? best.map { $0.start...$0.end }, selected: $selected)
                    .frame(height: 190)
                Text("Öre/kWh med moms, utan nätavgift och skatt." + (best == nil ? "" : " Den billigaste laddtiden är grön."))
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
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
