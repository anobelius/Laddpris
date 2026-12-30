import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var editing: String?

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { scroll in Form {
                Group {
                    area
                    contract.id("avtal")
                    home
                    house
                    cold.id("vinter")
                    driving
                    Section {
                        ForEach(Site.guides, id: \.1) { title, path in link(title, Site.url(path)) }
                    } header: { SectionTitle("Guider") }
                    Section { NavigationLink("Om appen") { AboutView() } }
                }
                .listRowBackground(Color.card).listRowSeparatorTint(Color.line)
            }
            .scrollContentBackground(.hidden).background(Color.bg)
            #if DEBUG
            .task { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo(UserDefaults.standard.string(forKey: "till") ?? "vinter", anchor: .center) } }
            #endif
            }
            .navigationTitle("Inställningar").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Text("Inställningar").font(.rubrik(18, .headline)) }
                ToolbarItemGroup(placement: .keyboard) { if editing != nil { Spacer(); Button("Klar") { editing = nil } } }
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }
    private func link(_ title: String, _ url: URL) -> some View { LinkRow(title: title, url: url) }
}

struct SectionTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).rubrik(18, .headline).foregroundStyle(Color.ink).textCase(nil).padding(.bottom, 2) }
}

/// En rad som öppnar en sida på webben, inne i appen.
private struct LinkRow: View {
    let title: String
    let url: URL
    var body: some View {
        Link(destination: url) {
            HStack {
                Text(title).foregroundStyle(Color.ink)
                Spacer()
                Image(systemName: "arrow.up.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.muted).accessibilityHidden(true)
            }
        }
    }
}

/// Länkar och källor, på en egen sida så att inställningarna blir kortare.
private struct AboutView: View {
    var body: some View {
        List {
            Group {
                Section {
                    LinkRow(title: "Elladda.nu", url: Site.url(""))
                    LinkRow(title: "Kontakt", url: Site.url("om#kontakt"))
                    LinkRow(title: "Integritet", url: Site.url("om#integritet"))
                } header: {
                    HStack(spacing: 10) {
                        LogoMark(size: 34).foregroundStyle(Color.brand)
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Elladda").rubrik(22, .title3).foregroundStyle(Color.ink)
                            Text("Version \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0")").font(.footnote).foregroundStyle(Color.muted)
                        }
                    }
                    .textCase(nil).padding(.vertical, 10)
                } footer: { Group { Text("Gratis och utan konto. Dina val sparas bara i telefonen. Beloppen i appen är uppskattningar.") }.foregroundStyle(Color.muted) }
                Section {
                    LinkRow(title: "Elpriser från Elpriset just nu.se", url: URL(string: "https://www.elprisetjustnu.se")!)
                    LinkRow(title: "Väderdata från SMHI, CC BY 4.0", url: URL(string: "https://www.smhi.se/")!)
                    LinkRow(title: "Laddstationer © OpenStreetMap contributors", url: URL(string: "https://www.openstreetmap.org/copyright")!)
                    LinkRow(title: "Typsnitt: Schibsted Grotesk, SIL Open Font License", url: URL(string: "https://github.com/schibsted/schibsted-grotesk")!)
                } header: { SectionTitle("Källor") } footer: { Group { Text("Bilderna på bilarna är AI-genererade illustrationer. Detaljer kan skilja sig från den riktiga bilen. Elladda är fristående och har ingen koppling till något bilmärke.") }.foregroundStyle(Color.muted) }
            }
            .listRowBackground(Color.card).listRowSeparatorTint(Color.line)
        }
        .scrollContentBackground(.hidden).background(Color.bg)
        .navigationTitle("Om appen").navigationBarTitleDisplayMode(.inline)
    }
}

private extension SettingsView {
    var area: some View {
        Section {
            AreaPicker().listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
            PlaceRow()
        } header: { SectionTitle("Elområde") } footer: { Group {
            Text((model.settings.autoArea ? "Välj ett elområde ovanför om du hellre vill ha samma hela tiden. " : "") + "Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.")
        }.foregroundStyle(Color.muted) }
    }

    // MARK: Elavtal och elnät

    @ViewBuilder var contract: some View {
        @Bindable var model = model
        Section {
            Segments(label: "Elavtal", items: Contract.allCases.map { ($0, $0.name) }, value: $model.settings.contract).listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
            if model.settings.contract == .fixed { NumberRow(title: "Ditt elpris", unit: "öre/kWh", hint: "t.ex. 120", limit: 0...1000, value: $model.settings.fixedPrice, editing: $editing) }
        } header: { SectionTitle("Elavtal och elnät") } footer: { Group {
            switch model.settings.contract {
            case .hour: Text("Priset ändras varje kvart. Appen visar när det är billigast att ladda.")
            case .month: Text("Räknas på månadens snittpris hittills. Elbolagen viktar snittet, så ditt pris kan skilja några öre.")
            case .fixed: Text("Elpriset per kWh i ditt avtal, med moms. Ingår påslaget redan, dra av det från priset, annars räknas det två gånger.")
            }
        }.foregroundStyle(Color.muted) }
        Section {
            Picker("Elnätsbolag", selection: $model.settings.network) {
                Text("Välj").tag(String?.none)
                // De i det valda elområdet först, de andra sist.
                if !networks(here: true).isEmpty { Section("Har effektavgift" + (model.settings.area.map { " i " + $0.rawValue } ?? "")) { ForEach(networks(here: true)) { Text($0.namn).tag(Optional($0.id)) } } }
                Section("Ingen effektavgift för villor") { ForEach(Network.all.filter(\.delar.isEmpty)) { Text($0.namn).tag(Optional($0.id)) } }
                if !networks(here: false).isEmpty { Section("Har effektavgift i andra elområden") { ForEach(networks(here: false)) { Text($0.namn).tag(Optional($0.id)) } } }
                Text("Annat nätbolag").tag(Optional(Network.other))
            }
            .pickerStyle(.navigationLink)
            if model.settings.network == Network.other {
                NumberRow(title: "Effektavgift", unit: "kr/kW", hint: "t.ex. 50", limit: 0...500, value: $model.settings.ownFee, editing: $editing)
            }
            NumberRow(title: "Avgifter", unit: "öre/kWh", hint: Fmt.num(automatic), limit: 0...500, value: Binding { model.settings.fees() } set: { v in
                // Tomt fält, eller samma belopp som nätbolagets, följer nätbolaget igen.
                model.settings.ownFees = v.flatMap { abs($0 - automatic) < 0.05 ? nil : $0 }
            }, editing: $editing)
            ForEach(feeChoices, id: \.title) { c in
                VStack(alignment: .leading, spacing: 0) {
                    if !c.why.isEmpty { Text(c.why).note() }
                    Button(c.title) { withAnimation(.snappy) { model.settings.ownFees = c.ore } }.buttonStyle(TextButton())
                }
            }
        } footer: { Group { Text(model.settings.wrongNetwork ?? feeNote) }.foregroundStyle(Color.muted) }
    }
    /// Avgifterna när man inte har skrivit in ett eget belopp.
    var automatic: Double { var s = model.settings; s.ownFees = nil; return s.fees() }
    var feeNote: String {
        let s = model.settings, g = s.grid()
        if s.ownFees != nil { return "Ditt eget belopp för nätavgift, energiskatt och påslag, med moms. Det ändras inte när du byter nätbolag." }
        guard let g else { return "Nätbolaget står på fakturan för elnätet och är ofta ett annat bolag än det du köper el av. Välj det, så räknar vi med rätt nätavgift och effektavgift. Tills dess räknar vi med ett ungefärligt snitt." }
        return "Med moms: nätavgift \(Fmt.num(g.grid))\u{a0}öre hos \(g.name)\(g.share > 0 ? ", varav \(Fmt.num(g.share, 2)) procent av elpriset" : ""), energiskatt \(Fmt.num(g.tax, 2))\u{a0}öre och ungefär \(Fmt.num(GridFee.markup))\u{a0}öre i påslag till elbolaget. Fasta månadsavgifter ingår inte."
            + (g.quarterly ? " Den del av nätavgiften som följer elpriset räknas med för varje kvart." : "")
    }
    /// Förslag på andra belopp, med samma regler som visaAvgift i sajtens app.js.
    var feeChoices: [(why: String, title: String, ore: Double?)] {
        let s = model.settings
        func one(_ v: Double) -> Double { (v * 10).rounded() / 10 }
        if s.ownFees != nil { return [("", "Räkna med \(Fmt.num(automatic)) öre i stället", nil)] }
        var out: [(why: String, title: String, ore: Double?)] = []
        if s.area == .SE2, s.network != "btea" { out.append(("I Jämtland, Västerbotten och flera andra kommuner i norr är skatten 12\u{a0}öre lägre.", "Räkna med lägre skatt", one(s.fees() - GridFee.north))) }
        if let g = s.grid(), s.network == "eon", s.area == .SE3 || s.area == .SE4, (s.fuse ?? 16) == 16 {
            out.append(("I E.ON:s område Syd, dit även Örebro hör, kostar nätet ca \(Fmt.num(GridFee.eonSmall))\u{a0}öre med 16\u{a0}A och högst 8\u{a0}000\u{a0}kWh om året.", "Räkna med det priset", one(g.total - g.grid + GridFee.eonSmall)))
        }
        return out
    }

    // MARK: Laddning hemma

    var home: some View {
        @Bindable var model = model
        return Section {
            Picker("Laddbox", selection: Binding(get: { model.settings.ownPower ? -1 : model.settings.box }, set: { v in
                var s = model.settings
                s.ownPower = v < 0
                if v > 0 { s.box = v }
                model.settings = s
            })) {
                ForEach(model.settings.allowedBoxes, id: \.self) { Text($0 == 2.3 ? "Vanligt uttag, 2,3 kW" : "\(Fmt.num($0)) kW").tag($0) }
                Text("Egen effekt").tag(-1.0)
            }
            if model.settings.ownPower {
                NumberRow(title: "Laddeffekt", unit: "kW", hint: "6,9", limit: 0.5...model.settings.maxOwnKw,
                          value: Binding(get: { model.settings.ownKw }, set: { if let v = $0 { model.settings.ownKw = v } }), editing: $editing)
            }
            Picker("Huvudsäkring", selection: $model.settings.fuse) {
                Text("Vet inte").tag(Double?.none)
                ForEach([16.0, 20, 25, 35], id: \.self) { Text("\(Int($0)) A").tag(Optional($0)) }
            }
        } header: { SectionTitle("Laddning hemma") } footer: { Group {
            Text((!model.settings.ownPower ? "" : model.settings.chosenCar?.fas == nil ? "Trefas: 6 A ger 4,1 kW, 8 A 5,5 kW, 10 A 6,9 kW, 13 A 9 kW och 16 A 11 kW. "
                    : "En fas: 10 A ger 2,3 kW, 13 A 3 kW, 16 A 3,7 kW" + ((model.settings.fuse ?? 63) < 32 ? ". " : ", 20 A 4,6 kW, 25 A 5,8 kW och 32 A 7,4 kW. "))
                 + (model.settings.fuse.map { "Med din huvudsäkring på \(Int($0)) A går det att välja högst \(model.settings.ownPower ? Fmt.num(model.settings.maxOwnKw) + " kW" : $0 < 32 ? "en laddbox på 16 A, så 7,4 och 22 kW går inte att välja" : "en laddbox på 32 A")." }
                    ?? "Säkringen står på fakturan för elnätet. Huset och bilen kan inte dra mer än den klarar."))
        }.foregroundStyle(Color.muted) }
    }

    // MARK: Temperatur och körsträcka

    var cold: some View {
        @Bindable var model = model
        return Section {
            ColdRows()
            Toggle("Räkna med laddförluster", isOn: $model.settings.losses).tint(.green)
        } header: { SectionTitle("Temperatur och laddförluster") } footer: { Group { Text(coldNote + " Laddförluster är ca 10 procent av elen, upp till 18 procent i kyla.") }.foregroundStyle(Color.muted) }
    }
    var driving: some View {
        @Bindable var model = model
        return Section {
            Toggle("Räkna med körsträcka", isOn: $model.settings.monthly).tint(.green)
            if model.settings.monthly {
                NumberRow(title: "Körsträcka", unit: "mil/månad", hint: "125", limit: 1...3000, slider: 25...400, step: 25,
                          value: Binding(get: { model.settings.mil }, set: { if let v = $0 { model.settings.mil = v } }), editing: $editing)
            }
        } header: { SectionTitle("Körsträcka") } footer: { Group {
            Text(model.settings.monthly ? "Används för kostnaden per månad och för effektavgiften. \(Fmt.num(model.settings.mil, 0)) mil i månaden är \(Fmt.num(model.settings.mil * 12, 0)) mil om året."
                 : "Kostnaden per månad visas inte. Effektavgiften räknas på 125 mil i månaden.")
        }.foregroundStyle(Color.muted) }
    }

    // MARK: Huset

    /// Huvudsäkringen och uppvärmningen, som delar på elen med bilen. Gäller även utan effektavgift.
    @ViewBuilder var house: some View {
        @Bindable var model = model
        if model.settings.fuse != nil || model.settings.feeNetwork {
            Section {
                if model.settings.fuse != nil {
                    Picker("Uppvärmning", selection: $model.settings.heating) {
                        Text("Inte vald").tag(Heating?.none)
                        ForEach(Heating.allCases) { Text($0.name).tag(Optional($0)) }
                    }
                    .pickerStyle(.navigationLink)
                    if let heating = model.settings.heating, heating != .fjarr {
                        NumberRow(title: "Uppvärmningens effekt", unit: "kW", hint: Fmt.num(heating.kw(at: model.settings.heatTemp)), limit: 0.1...30, value: $model.settings.heatKw, editing: $editing)
                    }
                }
                if model.settings.feeNetwork {
                    NumberRow(title: "Husets högsta effekt", unit: "kW", hint: Fmt.num(5 + model.settings.heatPower), limit: 0.5...50, value: $model.settings.houseKw, editing: $editing)
                    powers
                }
            } header: { SectionTitle("Huset") } footer: { Group { Text([model.settings.fuse == nil ? "" : heatNote, houseNote].filter { !$0.isEmpty }.joined(separator: "\n\n")) }.foregroundStyle(Color.muted) }
            .id("huset")
        }
    }
    var heatNote: String {
        let s = model.settings
        guard let fuse = s.fuse else { return "" }
        guard let heating = s.heating else { return "Välj husets huvudsakliga uppvärmning. Ju mer el den drar, desto mindre blir över till bilen. Tills du valt räknar vi utan värmen, och då kan laddeffekten bli för hög." }
        if heating == .fjarr { return "Drar nästan ingen el, så den påverkar inte laddningen." }
        let left = max(0, fuse * 0.69 - s.house.night), t = Winter(temperature: s.heatTemp).name
        return "\(heating.noun) räknas till " + (s.heatKw != nil ? "\(Fmt.num(s.heatPower))\u{a0}kW." : "ca \(Fmt.num(s.heatPower))\u{a0}kW vid \(t). Lämna tomt för den uppskattningen, eller skriv en egen.")
            + (left < 4.14 ? " Då räcker säkringen inte till trefasladdning hela natten." : " På natten räcker säkringen till ca \(Fmt.num(left))\u{a0}kW för bilen.")
            + (s.winter != .off || s.heatKw != nil ? "" : s.foundTemp != nil ? " Slå på Räkna med temperatur om det är kallare." : " Välj temperatur längre ner om det är kallare.")
    }
    var houseNote: String {
        let s = model.settings
        guard s.feeNetwork else { return "" }
        if let high = s.houseTooHigh { return high }
        if s.house.raised { return "Husets högsta effekt är mindre än värmen på \(Fmt.num(s.heatPower))\u{a0}kW och 1\u{a0}kW som huset drar på natten. Vi räknar därför med \(Fmt.num(s.house.top))\u{a0}kW. Kontrollera båda värdena." }
        let v = s.heatPower
        return "Husets högsta effekt är utan elbilen, med uppvärmningen inräknad. Den finns ofta på nätbolagets Mina sidor. Lämnar du tomt räknar vi med \(Fmt.num(5 + v))\u{a0}kW"
            + (v > 0 ? ": 5\u{a0}kW för huset och \(Fmt.num(v))\u{a0}kW för uppvärmningen." : ".")
    }
    var coldNote: String {
        let s = model.settings, why = "I kyla drar bilen mer, och mer av elen går förlorad i laddningen."
        if s.foundTemp != nil, model.place.allowed { return why }
        return (s.winter.temperature == nil ? "Hittar du temperaturen med knappen under Elområde behöver du inte välja här. " : "Räknar med \(s.winter.name) från SMHI, men uppdateras inte eftersom appen inte får använda din plats. ") + why
    }
    /// Svaret från kortet om effektavgift, bredvid säkringen och huset.
    @ViewBuilder var powers: some View {
        let s = model.settings, now = Date()
        if let car = model.car, let prices = model.prices {
            let plan = Plan(car: car, settings: s, prices: prices, now: now)
            if !plan.late, let c = PowerChoice(s, car: car, plan: plan, prices: prices, price: s.contract == .hour ? nil : s.contractPrice(model.month, prices: prices, now: now), now: now) {
                let save = c.saving(c.best), pause = plan.charge.fuseLimits && plan.charge.power < Double(plan.charge.phases) * 1.38 - 0.01
                LabeledContent("Högsta möjliga laddeffekt", value: "\(Fmt.num(c.highest))\u{a0}kW")
                VStack(alignment: .leading, spacing: 2) {
                    LabeledContent("Billigast för dig") { Text("\(Fmt.num(c.best.power))\u{a0}kW").fontWeight(.semibold).foregroundStyle(Color.ink) }
                    Text(pause ? "I snitt. Laddboxar behöver minst 6\u{a0}A per fas, så laddningen pausas när värmen går för fullt."
                         : c.best != c.chosen ? "Ca \(Fmt.num(save.fee + save.power, 0))\u{a0}kr billigare i månaden än \(Fmt.num(c.chosen.power))\u{a0}kW." : "Det är den effekt du har nu.")
                        .font(.caption).foregroundStyle(Color.muted)
                }
            }
        }
    }

    /// Nätbolagen med effektavgift, i det valda elområdet eller i de andra.
    func networks(here: Bool) -> [Network] {
        let area = model.settings.area?.rawValue
        return Network.all.filter { !$0.delar.isEmpty && (area == nil || $0.omr == area) == here }
    }
}

/// Ett tal med enhet. Sparas först när man är klar, så att man kan sudda och skriva utan att något ändras.
struct NumberRow: View {
    let title, unit, hint: String
    let limit: ClosedRange<Double>
    /// Med reglage under talet: dra för ett ungefärligt värde eller tryck på talet och skriv ett exakt.
    var slider: ClosedRange<Double>?
    var step = 1.0
    @Binding var value: Double?
    var editing: FocusState<String?>.Binding
    @State private var text = ""
    @State private var drag: Double?
    @State private var sliding = false
    /// Visas när talet låg utanför det rimliga och ändrades.
    @State private var changed: String?

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Text(title)
                Spacer(minLength: 8)
                TextField(hint, text: $text).keyboardType(.decimalPad).multilineTextAlignment(.center).focused(editing, equals: title)
                    .font(.body.weight(.semibold)).monospacedDigit()
                    .frame(width: 84, height: 36).background(Color.fill, in: .rect(cornerRadius: 10, style: .continuous))
                    .accessibilityLabel("\(title), \(unit)")
                Text(unit).foregroundStyle(Color.muted)
            }
            // Hela raden går att trycka på, inte bara siffran.
            .contentShape(.rect).onTapGesture { editing.wrappedValue = title }
            if let slider {
                Slider(value: Binding { min(slider.upperBound, max(slider.lowerBound, drag ?? value ?? slider.lowerBound)) } set: { raw in
                    // Avrundas här: med step ritar iOS en prick för varje steg.
                    let v = (raw / step).rounded() * step
                    if sliding { drag = v; text = Fmt.num(v, 0) } else { value = v }
                }, in: slider) { Text(title) } onEditingChanged: { on in
                    sliding = on
                    if on { editing.wrappedValue = nil } else if let v = drag { value = v; drag = nil; show() }
                }
                .tint(.brand)
            }
            if let changed { Text(changed).note().frame(maxWidth: .infinity, alignment: .leading) }
        }
        .onAppear { show() }
        .onDisappear { if editing.wrappedValue == title { store() } }
        .onChange(of: editing.wrappedValue) { old, new in if old == title && new != title { store() } }
        .onChange(of: value) { if editing.wrappedValue != title { show() } }
    }
    private func show() { text = value.map { Fmt.num($0, 2).replacingOccurrences(of: "\u{a0}", with: "") } ?? "" }
    private func store() {
        let v = Double(text.replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: " ", with: ""))
        let ok = v.map { min(limit.upperBound, max(limit.lowerBound, $0)) }
        changed = v != nil && ok != v ? "Vi räknar med \(Fmt.num(ok!, 2))\u{a0}\(unit), som är det \(v! > ok! ? "högsta" : "lägsta") som går." : nil
        value = ok
        show()
    }
}
