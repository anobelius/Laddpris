import SwiftUI

/// Kortet om effektavgift: vad laddningen kostar i månaden med din effekt, och med en annan. Svep eller tryck på pilarna för att byta.
struct PowerCard: View {
    @Environment(AppModel.self) private var model
    let car: Car
    let plan: Plan
    let prices: Prices
    let now: Date
    /// Sidan man har svept till, som effekt. nil = den som är billigast.
    @State private var shown: Double?
    @State private var forward = true

    private var s: Settings { model.settings }

    var body: some View {
        Card {
            let fee = plan.charge.fee ?? PowerFee(s, now: now)
            Text("Effektavgift" + (fee.map { $0.name.isEmpty ? "" : " hos " + $0.name } ?? "")).font(.headline)
            if let wrong = s.wrongNetwork {
                note(wrong + " Så länge räknar vi utan effektavgift.")
                settings
            } else if let high = s.houseTooHigh {
                note(high + " Rätta värdet i inställningarna, så räknar vi ut avgiften.")
                settings
            } else if let fee {
                if !fee.applies { note("Ingen effektavgift april–oktober.") }
                else if let choice = PowerChoice(s, car: car, plan: plan, prices: prices, price: price, previous: model.previousPower, now: now) { content(choice) }
                else { note("Med 0 mil i månaden blir det ingen effektavgift för laddningen.") }
            } else if let n = Network.find(s.network) {
                note("\(n.namn) tar ingen effektavgift av villor med vanlig säkring, enligt uppgifter från december 2026.")
            } else {
                note(s.network == Network.other ? "Fyll i priset per kW från elnätsfakturan." : "Välj ditt nätbolag, så räknar vi ut avgiften.")
                settings
            }
        }
        .onChange(of: "\(car.id) \(s.kw) \(s.ownPower)") { shown = nil }
    }
    private var price: Double? { s.contract == .hour ? nil : s.contractPrice(model.month, prices: prices, now: now) }
    private var settings: some View { Button("Öppna inställningar") { model.tab = .settings }.font(.headline) }
    private func note(_ t: String) -> some View { Text(t).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
    private func small(_ t: String) -> some View { Text(t).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }

    @ViewBuilder private func content(_ c: PowerChoice) -> some View {
        let i = shown.flatMap { p in c.pages.firstIndex { abs($0.power - p) < 0.05 } } ?? c.first
        let page = c.pages.indices.contains(i) ? c.pages[i] : nil, other = page.flatMap { $0.evening ? nil : $0 }
        let visible = other ?? c.chosen, split = c.invoices(visible)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                if let other {
                    column("Med \(kw(c.chosen.power)) (vald)", c.chosen.fee, c.invoices(c.chosen) != nil, when(c.chosen))
                    column("Med \(kw(other.power))" + (abs(other.power - c.best.power) < 0.05 && c.best != c.chosen ? " (bäst)" : ""), other.missing ? nil : other.fee, split != nil, when(other))
                        .id(other.power).transition(.push(from: forward ? .trailing : .leading))
                } else {
                    column((c.fee.weekdays ? "Vardag från" : "Från") + " kl.\u{a0}17", c.evening, false, "")
                    column(c.chosen.run == nil ? "Från kl.\u{a0}22" : plan.late ? "Laddar nu" : "Rekommenderad tid", c.chosen.fee, split != nil, c.chosen.run == nil ? "" : when(c.chosen))
                        .id(-1.0).transition(.push(from: forward ? .trailing : .leading))
                }
            }
            .clipped()
            if c.pages.count > 1 { arrows(c, i) }
        }
        .contentShape(.rect)
        // Rullningen upp och ned går före: bara ett drag åt sidan byter effekt.
        .gesture(DragGesture(minimumDistance: 20).onEnded { g in
            if abs(g.translation.width) > 40, abs(g.translation.width) > 1.5 * abs(g.translation.height) { step(c, i, g.translation.width < 0 ? 1 : -1) }
        })
        Text(sentence(c, other)).font(.subheadline).fixedSize(horizontal: false, vertical: true)
        if let other {
            Button { choose(c, other) } label: { Text("Räkna med \(kw(other.power))").font(.headline).frame(maxWidth: .infinity, minHeight: 30) }
                .buttonStyle(.bordered).buttonBorderShape(.capsule)
        }
        charger(c)
        small(info(c, other, visible, split))
        if let link = Network.find(s.network)?.lank.flatMap(URL.init) { Link("Nätbolagets prislista", destination: link).font(.caption.weight(.semibold)) }
        DisclosureGroup { small(method(c)).padding(.top, 6).frame(maxWidth: .infinity, alignment: .leading) } label: { Text("Så räknar vi").font(.caption.weight(.semibold)) }
    }

    private func column(_ title: String, _ kr: Double?, _ split: Bool, _ note: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            Text(kr.map { ($0 >= 0.5 ? "+" : "") + whole($0) } ?? "–").font(.system(size: 32, weight: .bold, design: .rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
            Text(split ? "på två fakturor" : "per månad").font(.caption2).foregroundStyle(.secondary)
            if !note.isEmpty { Text(note).font(.caption2).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

    private func arrows(_ c: PowerChoice, _ i: Int) -> some View {
        HStack {
            arrow("chevron.left", c, i, -1)
            Spacer()
            HStack(spacing: 7) { ForEach(c.pages.indices, id: \.self) { Circle().fill($0 == i ? Color.brand : Color(.systemGray4)).frame(width: 7, height: 7) } }.accessibilityHidden(true)
            Spacer()
            arrow("chevron.right", c, i, 1)
        }
    }
    private func arrow(_ icon: String, _ c: PowerChoice, _ i: Int, _ dir: Int) -> some View {
        let next = c.pages[target(c, i, dir)]
        return Button { step(c, i, dir) } label: {
            Image(systemName: icon).font(.subheadline.weight(.semibold)).frame(width: 44, height: 34).background(Color(.tertiarySystemFill), in: .capsule).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel(next.evening ? "Jämför med laddning kl. 17" : "Jämför med \(kw(next.power))")
    }
    /// 1 är nästa lägre effekt och -1 nästa högre. Från förslaget börjar man vid den valda effekten: 11, sedan 9, sedan 6,9.
    private func target(_ c: PowerChoice, _ i: Int, _ dir: Int) -> Int {
        var new = i + dir
        let higher = c.pages.filter { $0.power > c.chosen.power + 0.05 }.count, upTo = c.pages.filter { $0.power >= c.chosen.power - 0.05 }.count
        if shown == nil, !c.pages[i].evening {
            if dir > 0, upTo < c.pages.count, upTo != i { new = upTo }
            if dir < 0, higher > 0, higher - 1 != i { new = higher - 1 }
        }
        return (new + c.pages.count) % c.pages.count
    }
    private func step(_ c: PowerChoice, _ i: Int, _ dir: Int) {
        guard c.pages.count > 1 else { return }
        forward = dir > 0
        withAnimation(.snappy) { shown = c.pages[target(c, i, dir)].power }
    }
    /// Effekten som var vald innan går att välja igen.
    private func choose(_ c: PowerChoice, _ o: PowerChoice.Option) {
        let before = c.chosen.power
        withAnimation(.snappy) {
            shown = nil
            if let box = o.box { model.settings.choosePower(box, car: car) } else if let old = model.previous?.settings {
                model.settings.box = old.box; model.settings.ownPower = old.ownPower; model.settings.ownKw = old.ownKw; model.settings.altCharger = old.altCharger
            }
            model.remember(before, c.settings)
        }
    }

    /// Bilen kan ha en annan laddare än den vanliga, och då blir avgiften en annan.
    @ViewBuilder private func charger(_ c: PowerChoice) -> some View {
        if s.version(car) != car, let ac = car.ac, let alt = car.acAlt {
            small("Räknat med bilens laddare på \(kw(alt)).")
            Button("Räkna med vanlig laddare, \(kw(ac))") { model.settings.useAltCharger(false, car: car) }.font(.caption.weight(.semibold)).buttonStyle(.borderless)
        } else if let o = c.other {
            let mine = c.chosen.fee.rounded()
            small("Bilen finns med två olika laddare. Med den på \(kw(o.kw)) blir effektavgiften \(o.fee == mine ? "lika stor" : "\(o.fee > 0 ? "+" : "")\(whole(o.fee)) i stället för \(mine > 0 ? "+" : "")\(whole(mine))"), och laddningen tar ca \(Fmt.duration(o.hours)).")
            Button("Räkna med \(kw(o.kw))-laddaren") { model.settings.useAltCharger(true, car: car) }.font(.caption.weight(.semibold)).buttonStyle(.borderless)
        }
    }

    // MARK: Texterna, samma som på sajten

    private func kw(_ v: Double) -> String { Fmt.num(v) + "\u{a0}kW" }
    private func whole(_ v: Double) -> String { Fmt.num(v, 0) + "\u{a0}kr" }
    private func when(_ o: PowerChoice.Option) -> String {
        if o.missing { return "" }
        guard let r = o.run else { return "Från kl.\u{a0}22" }
        let t = r.start <= now.addingTimeInterval(1) ? "nu–" + Fmt.last(r, now: now) : Fmt.run(r, now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")
        return t.prefix(1).uppercased() + t.dropFirst() + (o.cost > 0 ? ". Laddningen \(Fmt.kr(o.cost))" : "")
    }
    private func sentence(_ c: PowerChoice, _ other: PowerChoice.Option?) -> String {
        let total = c.invoices(other ?? c.chosen) != nil ? " sammanlagt" : " i månaden", clock = s.ready.map { "kl.\u{a0}" + Ready.text($0) }
        if let other {
            let with = "Med \(kw(other.power)) "
            if other.missing { return with + (clock.map { "hinner bilen inte bli klar till \($0)." } ?? "hinner laddningen inte klart inom de elpriser som finns.") }
            let save = c.saving(other), net = save.fee + save.power
            return with + (abs(net) < 1 ? "blir kostnaden ungefär densamma." : net > 0 ? "sparar du ca \(whole(net))\(total)." : "blir det ca \(whole(-net)) dyrare\(total).")
        }
        let evening = c.evening, good = c.chosen.fee
        if evening > good + 0.5 { return "Du sparar ca \(whole(evening - good))\(total) på att inte ladda kl.\u{a0}17\(c.fee.weekdays ? " på vardagar" : "")." }
        if evening < 0.5 { return "Laddningen höjer inte avgiften." }
        if let run = c.chosen.run, (6..<22).contains(Day.hour(run.start)) {
            let night = c.fee.increase(startingAt: 22, energy: plan.charge.energy, plan.charge.draw)
            return "Avgiften blir lika stor \(plan.late ? "om du laddar nu." : "vid den rekommenderade tiden.")" + (night < good - 0.5 ? " Från kl.\u{a0}22 blir den \(whole(night))\(clock.map { ", men då hinner bilen inte bli klar till \($0)" } ?? "")." : "")
        }
        return plan.charge.hours > 8 ? "Laddningen hinner inte klart på natten, så avgiften blir lika stor." : "Avgiften blir lika stor på natten."
    }
    private var passes: String { plan.charge.passes < 0.95 ? "mindre än en laddning i månaden" : "ca \(Fmt.num(plan.charge.passes, plan.charge.passes < 9.5 ? 1 : 0)) laddningar i månaden" }

    private func info(_ c: PowerChoice, _ other: PowerChoice.Option?, _ visible: PowerChoice.Option, _ split: (Double, Double)?) -> String {
        let fee = c.fee, months = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"]
        func month(_ m: Int) -> String { months[(m + 11) % 12] }
        var t = ""
        if let split, let next = fee.next.first {
            t += "Laddningen går över månadsskiftet. Effektavgiften ökar med ca \(whole(split.0)) på fakturan för \(month(fee.month)) och ca \(whole(split.1)) på den för \(month(next.month)). "
        }
        if let other, other.run != nil, c.chosen.run != nil {
            let save = c.saving(other), net = save.fee + save.power
            if abs(save.power) >= 0.5 {
                t += "Effektavgiften blir \(save.fee == 0 ? "lika stor" : "ca \(whole(abs(save.fee))) \(save.fee > 0 ? "lägre" : "högre")") och elen ca \(whole(abs(save.power))) \(save.power < 0 ? "dyrare" : "billigare") i månaden, räknat på \(passes). "
            }
            // En enda laddning kan ge ett annat svar än en vana: då räknas färre av månadens toppar.
            if let once = c.once(other), abs(once) > 1, net * once > 0 {
                t += "Laddar du bara en gång i månaden är \(kw(once > 0 ? c.chosen.power : other.power)) ca \(whole(abs(once))) billigare av de här två. "
            }
            if c.late(other), let r = other.run { t += "Med \(kw(other.power)) blir bilen klar först \(Fmt.until(r.end, from: now, now: now).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")). " }
            else if net >= 1, let a = other.amps, other.power < c.chosen.power { t += "Sänk till \(a)\u{a0}A i laddboxens eller bilens app, om det går. " }
        }
        let top = c.top(visible), heat = s.heatPower > 0 ? ", värmen" : "", over = top > fee.cap + 0.05
        if top > 0 {
            t += over ? "Huset\(heat) och bilen drar då högst ca \(kw(fee.cap)) tillsammans, så mycket som säkringen klarar. Laddboxen behöver då lastbalansering, och laddningen kan ta längre tid. "
                : "Snittet under en timme, som nätbolaget mäter, blir då högst ca \(kw(top)) för huset\(heat) och bilen. "
        }
        t += "Avgiften tillkommer utöver laddkostnaden. Pris: \(fee.text)."
        if s.network == "nacka" { t += " Nacka Energi tar också ca 28\u{a0}öre mer per kWh för överföringen vardagar kl.\u{a0}06–22 november–mars. \(s.contract == .hour ? "Det är inräknat i laddkostnaden." : "Den stora laddkostnaden högst upp gäller övriga tider.")" }
        if !fee.levels.isEmpty {
            let need = min(max(top, fee.house.top), fee.cap)
            t += " Avtalet har också en effektnivå på 6, 10, 14 eller 43\u{a0}kW som gäller dygnet runt, även när avgiften är 0\u{a0}kr."
                + (top > 0 ? " Med den här laddningen behöver du \(Fmt.num(fee.levels.first { $0 >= need } ?? fee.levels.last!, 0))\u{a0}kW." : "")
                + " Går du över nivån mer än tre gånger på ett år flyttas du till den ordinarie avgiften."
        }
        if let next = fee.next.first, next.text != fee.text { t += " Från den 1 \(month(next.month)): \(next.text)." }
        if fee.name.isEmpty { t += " Det är en förenklad uppskattning: vi räknar med samma pris hela dygnet och månadens högsta timme. Har ditt nätbolag andra tider, eller räknar snittet av flera toppar, kan avgiften bli en annan." }
        if Network.find(s.network)?.alternativ == true { t += " Beloppet gäller standardprislistan. Har du valt den alternativa prislistan, med olika pris dag och natt, stämmer det inte." }
        return t
    }

    private func method(_ c: PowerChoice) -> String {
        let fee = c.fee, house = fee.house, few = fee.few, n = fee.peaks == 5 ? "fem" : "tre"
        var t = fee.peaks == 1 ? "Månadens högsta timme räknas, så det räcker att ladda så en gång. " : ""
        if fee.peaks > 1 {
            t += "Snittet av månadens \(n) högsta timmar räknas"
            if fee.sameDay { t += ". Prislistan säger inte att de måste vara från olika dygn, så flera timmar från samma laddning räknas. " }
            else {
                t += few ? ", och med din körsträcka blir det \(passes). Därför räknas bara en del av höjningen. Laddar du oftare men kortare kan avgiften bli högre. Ett laddpass över midnatt kan höja toppen två dygn, och då räknas båda. "
                    : ", så beloppet gäller om du laddar så minst \(n) dagar i månaden. "
            }
        }
        t += "Vi räknar bara det som laddningen lägger till, jämfört med samma hus utan laddning. "
        t += (s.houseKw != nil && !house.raised ? "Huset räknas med den högsta effekt du angett, " : "Huset antas dra som mest ") + "\(kw(house.top)), och på natten kl.\u{a0}22–06 \(kw(house.load(0))). "
        if s.heatPower > 0 { t += "Uppvärmningen ingår med \(kw(s.heatPower)) dygnet runt. " }
        if let fuse = s.fuse { t += "Huvudsäkringen på \(Int(fuse))\u{a0}A klarar ca \(kw(fee.cap)) med jämn belastning, så toppen räknas aldrig högre än så. " }
        if plan.charge.slowerByDay { t += "På dagen blir därför mindre över till bilen, och laddningen tar längre tid. " }
        if !c.pages.isEmpty { t += "En lägre laddeffekt föreslås bara när bilen hinner bli klar till kl.\u{a0}\(s.ready.map(Ready.text) ?? "7"). " }
        if fee.weekdays { t += "Helger, röda dagar, \(fee.thursday ? "skärtorsdagen, " : "")julafton och nyårsafton \(fee.parts.contains { $0.tider.isEmpty } ? "gäller bara priset för hela dygnet" : "räknas inte"). " }
        return t + (Network.find(s.network)?.lagenhet == true ? "Här betalar även lägenheter effektavgift." : "Bor du i lägenhet betalar du oftast ingen effektavgift.")
    }
}

/// Orange triangel när klartiden är på, så att den inte glöms kvar.
struct ReadyCard: View {
    @Environment(AppModel.self) private var model
    let plan: Plan
    let now: Date
    var body: some View {
        if let minutes = model.settings.ready {
            Card(vertical: 14) {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: "exclamationmark.triangle.fill").font(.title3).foregroundStyle(Color(.systemOrange)).accessibilityLabel("Observera")
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Klar senast \(Ready.text(minutes)) är på").font(.subheadline.weight(.semibold))
                        Text(plan.late ? "Bilen hinner inte bli klar till dess. Välj en senare tid, ladda till en lägre nivå eller starta nu." : (plan.readyCost(now: now).map { $0 + " " } ?? "") + "Gäller varje dag tills du tar bort den.")
                            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    Button("Ta bort") { withAnimation(.snappy) { model.settings.ready = nil } }.font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
                }
            }
        }
    }
}
