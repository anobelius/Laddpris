import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var editingFees: Bool

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                Section("Elområde") { AreaPicker().listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12)) }
                Section {
                    Picker("Laddbox", selection: $model.settings.box) {
                        ForEach(Settings.boxes, id: \.self) { Text($0 == 2.3 ? "Vanligt uttag, 2,3 kW" : "\(Fmt.num($0)) kW").tag($0) }
                    }
                    LabeledContent("Avgifter") {
                        HStack(spacing: 4) {
                            TextField("80", value: $model.settings.fees, format: .number.locale(Locale(identifier: "sv_SE")))
                                .keyboardType(.decimalPad).multilineTextAlignment(.trailing).focused($editingFees)
                            Text("öre/kWh").foregroundStyle(.secondary)
                        }
                    }
                } header: { Text("Laddning hemma") } footer: { Text("Avgifter är nätavgift, energiskatt och elbolagets påslag, med moms. 80 öre är ett ungefärligt snitt.") }
                Section {
                    Picker("Vinter", selection: $model.settings.winter) { ForEach(Winter.allCases) { Text($0.name).tag($0) } }.pickerStyle(.segmented)
                } header: { Text("Vinter") } footer: { Text("I kyla drar bilen mer och mer av elen går förlorad i laddningen.") }
                Section {
                    Picker("Utseende", selection: $model.settings.theme) {
                        Text("Automatiskt").tag(Theme?.none)
                        Text("Ljust").tag(Theme?.some(.light))
                        Text("Mörkt").tag(Theme?.some(.dark))
                    }
                    .pickerStyle(.segmented)
                } header: { Text("Utseende") } footer: { Text("Automatiskt följer telefonens läge.") }
                Section {
                    Link("Elladda.nu", destination: URL(string: "https://www.elladda.nu/")!)
                    Link("Kontakt", destination: URL(string: "https://www.elladda.nu/om#kontakt")!)
                    Link("Integritet", destination: URL(string: "https://www.elladda.nu/om#integritet")!)
                    Link("Elpriser från Elpriset just nu.se", destination: URL(string: "https://www.elprisetjustnu.se")!)
                    Link("Laddstationer © OpenStreetMap contributors", destination: URL(string: "https://www.openstreetmap.org/copyright")!)
                } header: { Text("Om appen") } footer: { Text("Räknat med cirka 10 procent laddförluster. Beloppen är uppskattningar.") }
            }
            .navigationTitle("Inställningar")
            .scrollDismissesKeyboard(.interactively)
            .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Klar") { editingFees = false } } }
            .onChange(of: model.settings.fees) { _, v in if v < 0 || v > 1000 { model.settings.fees = min(1000, max(0, v)) } }
        }
    }
}
