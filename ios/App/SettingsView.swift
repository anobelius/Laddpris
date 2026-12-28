import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var editing: String?

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { scroll in Form {
                Section {
                    AreaPicker().listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
                    AreaRow()
                } header: { Text("Elområde") } footer: {
                    Text(model.settings.autoArea ? "Välj ett elområde ovanför om du hellre vill ha samma hela tiden. Din plats lämnar aldrig telefonen." : "Din plats lämnar aldrig telefonen när elområdet hittas.")
                }
                Section {
                    Picker("Elavtal", selection: $model.settings.contract) { ForEach(Contract.allCases) { Text($0.name).tag($0) } }.pickerStyle(.segmented)
                    if model.settings.contract == .fixed { NumberRow(title: "Ditt elpris", unit: "öre/kWh", hint: "t.ex. 120", limit: 0...1000, value: $model.settings.fixedPrice, editing: $editing) }
                } header: { Text("Elavtal") } footer: {
                    switch model.settings.contract {
                    case .hour: Text("Priset ändras varje kvart. Appen visar när det är billigast att ladda.")
                    case .month: Text("Räknas på månadens snittpris hittills. Elbolagen viktar snittet, så ditt pris kan skilja några öre.")
                    case .fixed: Text("Elpriset per kWh i ditt avtal, med moms. Ingår påslaget redan, dra av det från priset, annars räknas det två gånger.")
                    }
                }
                Section {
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
                    NumberRow(title: "Avgifter", unit: "öre/kWh", hint: "80", limit: 0...1000, slider: 0...200, step: 5,
                              value: Binding(get: { model.settings.fees }, set: { if let v = $0 { model.settings.fees = v } }), editing: $editing)
                    Toggle("Räkna med laddförluster", isOn: $model.settings.losses).tint(.green)
                } header: { Text("Laddning hemma") } footer: {
                    Text((!model.settings.ownPower ? "" : model.settings.chosenCar?.fas == nil ? "Trefas: 6 A ger 4,1 kW, 8 A 5,5 kW, 10 A 6,9 kW, 13 A 9 kW och 16 A 11 kW. "
                            : "En fas: 10 A ger 2,3 kW, 13 A 3 kW, 16 A 3,7 kW" + ((model.settings.activeFuse ?? 63) < 32 ? ". " : ", 20 A 4,6 kW, 25 A 5,8 kW och 32 A 7,4 kW. "))
                         + (model.settings.activeFuse.map { "Med din huvudsäkring på \(Int($0)) A går det att välja högst \(model.settings.ownPower ? Fmt.num(model.settings.maxOwnKw) + " kW" : $0 < 32 ? "en laddbox på 16 A, så 7,4 och 22 kW går inte att välja" : "en laddbox på 32 A"). " } ?? "")
                         + "Avgifter är nätavgift, energiskatt och elbolagets påslag, med moms. 80 öre är ett ungefärligt snitt. Laddförluster är ca 10 procent av elen, upp till 18 procent i kyla.")
                }
                Section {
                    Toggle("Räkna med effektavgift", isOn: $model.settings.powerFee).tint(.green)
                    if model.settings.powerFee {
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
                            NumberRow(title: "Avgift", unit: "kr/kW", hint: "t.ex. 50", limit: 0...500, value: $model.settings.ownFee, editing: $editing)
                        }
                        if model.settings.network == Network.other || Network.find(model.settings.network)?.delar.isEmpty == false {
                            Picker("Huvudsäkring", selection: $model.settings.fuse) {
                                Text("Vet inte").tag(Double?.none)
                                ForEach([16.0, 20, 25, 35], id: \.self) { Text("\(Int($0)) A").tag(Optional($0)) }
                            }
                        }
                    }
                } footer: {
                    if let wrong = model.settings.wrongNetwork { Text(wrong) }
                    else { Text("Nätbolaget och huvudsäkringen står på fakturan för elnätet. Säkringen avgör också hur snabbt bilen kan ladda. Nätbolaget är ofta ett annat bolag än det du köper el av.") }
                }
                Section {
                    Toggle("Räkna med körsträcka", isOn: $model.settings.monthly).tint(.green)
                    if model.settings.monthly {
                        NumberRow(title: "Körsträcka", unit: "mil/månad", hint: "125", limit: 1...3000, slider: 25...400, step: 25,
                                  value: Binding(get: { model.settings.mil }, set: { if let v = $0 { model.settings.mil = v } }), editing: $editing)
                    }
                } header: { Text("Körning") } footer: {
                    Text(model.settings.monthly ? "Används för kostnaden per månad och för effektavgiften. \(Fmt.num(model.settings.mil, 0)) mil i månaden är \(Fmt.num(model.settings.mil * 12, 0)) mil om året."
                         : "Kostnaden per månad visas inte. Effektavgiften räknas på 125 mil i månaden.")
                }
                Section { TemperatureRow() } header: { Text("Temperatur") } footer: {
                    Text("Räknar med hur kallt det är där du är, och uppdateras när du öppnar appen. Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.")
                }
                Section {
                    Picker("Vinter", selection: Binding(get: { model.settings.winter }, set: { model.weather.cancel(); model.settings.winter = $0 })) {
                        ForEach(Winter.allCases) { Text($0.name).tag($0) }
                    }
                    .pickerStyle(.segmented)
                } header: { Text("Vinter") } footer: {
                    Text((model.settings.winter.temperature == nil ? "" : "Temperaturen ovanför används just nu. Välj här om du hellre vill räkna på en viss kyla. ")
                         + "I kyla drar bilen mer, och mer av elen går förlorad i laddningen.")
                }
                .id("vinter")
                Section { NavigationLink("Om appen") { AboutView() } }
            }
            #if DEBUG
            .task { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo("vinter", anchor: .center) } }
            #endif
            }
            .navigationTitle("Inställningar")
            .scrollDismissesKeyboard(.interactively)
            // Hela talet markeras, så att det nya kan skrivas direkt utan att sudda.
            .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { n in
                guard let field = n.object as? UITextField, field.keyboardType == .decimalPad else { return }
                DispatchQueue.main.async { field.selectAll(nil) }
            }
            .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Klar") { editing = nil } } }
        }
    }
}

/// Länkar och källor, på en egen sida så att inställningarna blir kortare.
private struct AboutView: View {
    var body: some View {
        List {
            Section {
                Link("Elladda.nu", destination: URL(string: "https://www.elladda.nu/")!)
                Link("Kontakt", destination: URL(string: "https://www.elladda.nu/om#kontakt")!)
                Link("Integritet", destination: URL(string: "https://www.elladda.nu/om#integritet")!)
            } footer: { Text("Beloppen i appen är uppskattningar.") }
            Section("Källor") {
                Link("Elpriser från Elpriset just nu.se", destination: URL(string: "https://www.elprisetjustnu.se")!)
                Link("Väderdata från SMHI, CC BY 4.0", destination: URL(string: "https://www.smhi.se/")!)
                Link("Laddstationer © OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
            }
        }
        .navigationTitle("Om appen").navigationBarTitleDisplayMode(.inline)
    }
}

private extension SettingsView {
    /// Nätbolagen med effektavgift, i det valda elområdet eller i de andra.
    func networks(here: Bool) -> [Network] {
        let area = model.settings.area?.rawValue
        return Network.all.filter { !$0.delar.isEmpty && (area == nil || $0.omr == area) == here }
    }
}

/// Ett tal med enhet. Sparas först när man är klar, så att man kan sudda och skriva utan att något ändras.
private struct NumberRow: View {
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

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Text(title)
                Spacer(minLength: 8)
                TextField(hint, text: $text).keyboardType(.decimalPad).multilineTextAlignment(.center).focused(editing, equals: title)
                    .font(.system(.body, design: .rounded).weight(.bold)).monospacedDigit()
                    .frame(width: 84, height: 36).background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 10, style: .continuous))
                    .accessibilityLabel("\(title), \(unit)")
                Text(unit).foregroundStyle(.secondary)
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
                .tint(.choice)
            }
        }
        .onAppear { show() }
        .onDisappear { if editing.wrappedValue == title { store() } }
        .onChange(of: editing.wrappedValue) { old, new in if old == title && new != title { store() } }
        .onChange(of: value) { if editing.wrappedValue != title { show() } }
    }
    private func show() { text = value.map { Fmt.num($0, 2).replacingOccurrences(of: "\u{a0}", with: "") } ?? "" }
    private func store() {
        let v = Double(text.replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: " ", with: ""))
        value = v.map { min(limit.upperBound, max(limit.lowerBound, $0)) }
        show()
    }
}
