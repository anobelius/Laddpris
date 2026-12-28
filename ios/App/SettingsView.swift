import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var editing: String?

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            ScrollViewReader { scroll in Form {
                Section("Elområde") { AreaPicker().listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12)) }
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
                        ForEach(Settings.boxes, id: \.self) { Text($0 == 2.3 ? "Vanligt uttag, 2,3 kW" : "\(Fmt.num($0)) kW").tag($0) }
                        Text("Egen effekt").tag(-1.0)
                    }
                    if model.settings.ownPower {
                        NumberRow(title: "Laddeffekt", unit: "kW", hint: "6,9", limit: 0.5...400,
                                  value: Binding(get: { model.settings.ownKw }, set: { if let v = $0 { model.settings.ownKw = v } }), editing: $editing)
                    }
                    NumberRow(title: "Avgifter", unit: "öre/kWh", hint: "80", limit: 0...1000,
                              value: Binding(get: { model.settings.fees }, set: { if let v = $0 { model.settings.fees = v } }), editing: $editing)
                } header: { Text("Laddning hemma") } footer: {
                    Text((model.settings.ownPower ? "Trefas: 6 A ger 4,1 kW, 8 A 5,5 kW, 10 A 6,9 kW, 13 A 9 kW och 16 A 11 kW. " : "")
                         + "Avgifter är nätavgift, energiskatt och elbolagets påslag, med moms. 80 öre är ett ungefärligt snitt.")
                }
                Section {
                    Toggle("Räkna med effektavgift", isOn: $model.settings.powerFee).tint(.cheap)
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
                    else { Text("Nätbolaget och huvudsäkringen står på fakturan för elnätet. Nätbolaget är ofta ett annat bolag än det du köper el av.") }
                }
                Section {
                    NumberRow(title: "Körsträcka", unit: "mil/månad", hint: "125", limit: 1...3000,
                              value: Binding(get: { model.settings.mil }, set: { if let v = $0 { model.settings.mil = v } }), editing: $editing)
                } header: { Text("Körning") } footer: { Text("Används för kostnaden per månad och för effektavgiften. 125 mil i månaden är 1 500 mil om året.") }
                Section {
                    Picker("Vinter", selection: Binding(get: { model.settings.winter }, set: { model.weather.cancel(); model.settings.winter = $0 })) {
                        ForEach(Winter.allCases) { Text($0.name).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    TemperatureRow()
                } header: { Text("Vinter") } footer: {
                    Text("I kyla drar bilen mer och mer av elen går förlorad i laddningen. Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.")
                }
                .id("vinter")
                Section {
                    Link("Elladda.nu", destination: URL(string: "https://www.elladda.nu/")!)
                    Link("Kontakt", destination: URL(string: "https://www.elladda.nu/om#kontakt")!)
                    Link("Integritet", destination: URL(string: "https://www.elladda.nu/om#integritet")!)
                    Link("Elpriser från Elpriset just nu.se", destination: URL(string: "https://www.elprisetjustnu.se")!)
                    Link("Väderdata från SMHI, CC BY 4.0", destination: URL(string: "https://www.smhi.se/")!)
                    Link("Laddstationer © OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
                } header: { Text("Om appen") } footer: { Text("Räknat med cirka 10 procent laddförluster. Beloppen är uppskattningar.") }
            }
            #if DEBUG
            .task { if UserDefaults.standard.bool(forKey: "ner") { try? await Task.sleep(for: .seconds(1)); scroll.scrollTo("vinter", anchor: .center) } }
            #endif
            }
            .navigationTitle("Inställningar")
            .scrollDismissesKeyboard(.interactively)
            .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Klar") { editing = nil } } }
        }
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
    @Binding var value: Double?
    var editing: FocusState<String?>.Binding
    @State private var text = ""

    var body: some View {
        LabeledContent(title) {
            HStack(spacing: 4) {
                TextField(hint, text: $text).keyboardType(.decimalPad).multilineTextAlignment(.trailing).focused(editing, equals: title)
                    .accessibilityLabel("\(title), \(unit)")
                Text(unit).foregroundStyle(.secondary)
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
