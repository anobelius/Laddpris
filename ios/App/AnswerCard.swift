import SwiftUI

/// Svaret: vad laddningen kostar och när det är billigast.
struct AnswerCard: View {
    @Environment(AppModel.self) private var model
    let car: Car
    let plan: Plan
    let prices: Prices
    let now: Date

    private var c: Charge { plan.charge }
    private var s: Settings { model.settings }
    private var fees: String { c.fees > 0 ? "med moms och avgifter" : "med moms, utan avgifter" }

    var body: some View {
        Deep { if s.contract == .hour { hourly } else { flat } }.foregroundStyle(.white)
    }

    // MARK: Kvartspris

    @ViewBuilder private var hourly: some View {
        if let best = plan.best {
            let time = headline(best)
            top(plan.late ? "Så här blir det nu" : "Billigast att ladda", share: "Elladda: \(time). Då kostar det ca \(Fmt.kr(best.cost)) att ladda \(car.isCustom ? "bilen" : car.name) från \(Int(s.from)) till \(Int(s.to)) %.")
            cost(best.cost, perMil: best.cost / c.energy * c.gridPerMil)
            Text(time).rubrik(18, .headline, bold: false).foregroundStyle(Color.djupMork).fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 13)
                .background(Color.djupLjus, in: .rect(cornerRadius: 14, style: .continuous))
            small(detail(best))
            // Utan knapp och påminnelse ska raden inte lämna ett tomrum.
            VStack(spacing: 10) {
                if best.start.timeIntervalSince(now) > 60 || (model.reminder.date ?? .distantPast) > now { ReminderRow(best: best, car: car, now: now) }
                StartRow(charge: c, prices: prices, best: best, now: now)
            }
            if best.start.timeIntervalSince(now) > 60, let run = plan.nowRun { chargeNow(run, best) }
        } else {
            Text("Elpriserna räcker inte hela laddningen").rubrik(22, .title2)
            small((c.full ? "Huset tar hela huvudsäkringen, även på natten. Kontrollera säkringen och uppvärmningen i inställningarna."
                   : "Den tar ca \(Fmt.duration(c.hours)).\(c.fuseLimits ? " Huvudsäkringen räcker bara till \(Fmt.num(c.power)) kW." : "")") + (prices.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl. 13."))
            StartRow(charge: c, prices: prices, best: nil, now: now)
        }
    }

    /// "Ladda i natt kl. 01:15–06:30", eller "Ladda nu, börja senast kl. 02:45" när den billiga tiden pågår.
    private func headline(_ best: Run) -> String {
        if plan.late { return "Börja ladda nu" }
        let when = plan.span.map { Fmt.span($0, now: now) } ?? Fmt.run(best, now: now)
        return "Ladda " + when.replacingOccurrences(of: "om du börjar", with: "nu, börja").replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")
    }

    private func detail(_ best: Run) -> String {
        var t = ""
        if let span = plan.span {
            let started = span.start <= now.addingTimeInterval(1), from = best.start <= now.addingTimeInterval(1) ? "nu" : "kl.\u{a0}" + Day.clock(best.start)
            if !started { t += "Börja senast \(Fmt.until(span.latest, from: max(span.start, now), now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")). " }
            t += "Laddningen tar ca \(Fmt.duration(c.hours)). Allra billigast \(from)\(from == "nu" ? " till " : "–")\(Fmt.last(best, now: now)), annars högst \(Fmt.extra(span.extra)) dyrare."
        } else { t += "Laddningen tar ca \(Fmt.duration(c.hours))." }
        if c.fuseLimits { t += " Huvudsäkringen räcker till \(Fmt.num(c.power))\u{a0}kW." }
        if c.squeezed != nil { t += " Det kan ta lite längre tid om huset drar mycket samtidigt." }
        if let worst = c.dearest(plan.slots, now: now), !plan.late {
            let diff = worst.cost - best.cost
            if diff >= 5, diff >= worst.cost * 0.1 { t += " Ca \(Fmt.num(diff, 0))\u{a0}kr billigare än att börja \(Day.word(worst.start, now: now)) kl.\u{a0}\(Day.clock(worst.start)), när det är som dyrast." }
        }
        return t
    }

    @ViewBuilder private func chargeNow(_ run: Run, _ best: Run) -> some View {
        let day = HourPrice.all(prices.slots(on: now)), level = PriceLevel(day.last { $0.id <= now }?.ore ?? 0, in: day), diff = run.cost - best.cost
        Rectangle().fill(Color.djupLinje).frame(height: 1)
        VStack(alignment: .leading, spacing: 3) {
            HStack {
                Text("Ladda nu").font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag)
                Spacer()
                Text(level == .mid ? "Medelpris just nu" : level.name + " just nu").font(.subheadline.weight(.semibold)).foregroundStyle(level.onDeep)
            }
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(Fmt.kr(run.cost)).rubrik(26, .title2)
                if diff >= 0.5 { Text("\(Fmt.kr(diff)) dyrare\(run.cost > 0 ? " (\(Fmt.num(diff / run.cost * 100, 0))\u{a0}%)" : "")").font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag) }
            }
            .lineLimit(1).minimumScaleFactor(0.7)
            small("Klar \(Fmt.until(run.end, from: now, now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}"))" + (run.fee > best.fee + 1 ? ". Effektavgiften blir ca \(Fmt.num(run.fee - best.fee, 0))\u{a0}kr högre den här månaden." : ""))
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Månadspris och fast pris

    @ViewBuilder private var flat: some View {
        if let price = s.contractPrice(model.month, prices: prices, now: now) {
            let total = c.energy * price + (plan.best?.extra ?? plan.nowRun?.extra ?? 0)
            top(s.contract == .fixed ? "Med ditt fasta pris" : "Med ditt månadspris", share: "Elladda: Det kostar ca \(Fmt.kr(total)) att ladda \(car.isCustom ? "bilen" : car.name) från \(Int(s.from)) till \(Int(s.to)) %.")
            cost(total, perMil: total / max(0.01, c.energy) * c.gridPerMil)
            small("Elen kostar lika mycket när du än laddar.\(s.contract == .month ? " Räknat på månadens snittpris hittills." : "") Laddningen tar ca \(Fmt.duration(c.hours)).\(cheapest.map { compare(total - $0.cost) } ?? "")")
            StartRow(charge: c, prices: prices, best: nil, now: now)
        } else if s.contract == .fixed {
            Text("Fyll i ditt elpris").rubrik(22, .title2)
            small("Då räknar vi ut vad laddningen kostar.")
            Button("Öppna inställningar") { model.tab = .settings }.buttonStyle(MainButton(deep: true))
        } else {
            Text("Månadens snittpris kunde inte hämtas").rubrik(22, .title2)
            small("Kontrollera att du har nät. Appen försöker igen av sig själv.")
        }
    }
    /// Samma laddning med kvartspris, på den billigaste tiden.
    private var cheapest: Run? {
        var x = c
        x.flat = false
        return x.cheapest(plan.slots, now: now, deadline: plan.deadline, onlyNow: plan.late)
    }
    private func compare(_ diff: Double) -> String {
        abs(diff) < 0.5 ? " Med kvartspris hade det kostat ungefär lika mycket."
            : " Med kvartspris hade det kostat \(Fmt.kr(abs(diff))) \(diff > 0 ? "mindre" : "mer") på den billigaste tiden."
    }

    // MARK: Delarna

    private func top(_ title: String, share: String) -> some View {
        HStack {
            Text(title).font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag)
            Spacer()
            ShareLink(item: Site.url(""), message: Text(share)) {
                Image(systemName: "square.and.arrow.up").font(.body.weight(.medium)).foregroundStyle(Color.djupLjus).frame(width: 44, height: 44).contentShape(.rect)
            }
            .accessibilityLabel("Dela resultatet")
        }
        .padding(.top, -12).padding(.trailing, -12).padding(.bottom, -16)
    }
    private func cost(_ v: Double, perMil: Double) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            BigCost(cost: v)
            Text("ca \(Fmt.kr(perMil)) per mil, \(fees)").font(.subheadline).foregroundStyle(Color.djupSvag).fixedSize(horizontal: false, vertical: true)
        }
    }
    private func small(_ t: String) -> some View { Text(t).font(.subheadline).foregroundStyle(Color.djupSvag).fixedSize(horizontal: false, vertical: true) }
}
