import SwiftUI

/// Alla elbilar, sorterade efter märke. Utan bilder och loggor i den första versionen.
struct CarsView: View {
    @State private var path: [Car] = []
    var body: some View {
        NavigationStack(path: $path) {
            CarList { path.append($0) }
                .navigationTitle("Bilar").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .principal) { CarHeading().font(.title.bold()).frame(maxWidth: .infinity, alignment: .leading) } }
                .navigationDestination(for: Car.self) { CarView(car: $0) }
                #if DEBUG
                .onAppear { if path.isEmpty, let c = Car.find(UserDefaults.standard.string(forKey: "visa")) { path = [c] } }
                #endif
        }
    }
}

/// Samma rubrik som på sajten, med frågan nedtonad.
struct CarHeading: View {
    var body: some View {
        (Text("Bil. ") + Text("Vilken kör du?").foregroundStyle(.secondary)).lineLimit(1).minimumScaleFactor(0.6).accessibilityAddTraits(.isHeader)
    }
}

struct CarList: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var asking = false
    @State private var battery = ""
    /// Bilen som är markerad i välkomstskärmen, innan valet är sparat.
    var chosen: Car?
    let pick: (Car) -> Void
    private var marked: String? { chosen?.id ?? model.settings.car }

    private static let brands: [(String, [Car])] = Dictionary(grouping: Car.all, by: \.brand)
        .sorted { $0.key.compare($1.key, locale: Locale(identifier: "sv_SE")) == .orderedAscending }.map { ($0.key, $0.value) }

    var body: some View {
        let hits = query.isEmpty ? [] : Car.search(query, in: Car.all)
        List {
            if query.isEmpty {
                let mine = model.settings.myCars.compactMap { model.settings.find($0) }
                if !mine.isEmpty { Section(mine.count > 1 ? "Dina bilar" : "Din bil") { ForEach(mine) { row($0, full: true) } } }
                Section { other } footer: { Text("Om din bil saknas, eller om du vill ange batteriets storlek själv.") }
                Section("Populära") { ForEach(Car.all.filter { $0.popular == true }) { row($0, full: true) } }
                ForEach(Self.brands, id: \.0) { brand, cars in
                    Section(brand) { ForEach(cars) { row($0, full: false) } }
                }
            } else {
                ForEach(hits) { row($0, full: true) }
                Section { other }
            }
        }
        .overlay { if !query.isEmpty && hits.isEmpty { ContentUnavailableView.search(text: query).allowsHitTesting(false) } }
        .alert("Annan bil", isPresented: $asking) {
            TextField("60", text: $battery).keyboardType(.decimalPad)
            Button("Avbryt", role: .cancel) {}
            Button("Klar") {
                guard let kwh = Double(battery.replacingOccurrences(of: ",", with: ".")), kwh > 0 else { return }
                model.settings.battery = min(250, max(5, kwh))
                pick(.custom(kwh: model.settings.battery))
            }
        } message: { Text("Hur stort är batteriet, i kWh?") }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Sök bland \(Car.all.count) elbilar")
        .autocorrectionDisabled()
    }

    private var other: some View {
        Button { ask() } label: {
            HStack {
                Text(chosen?.isCustom == true ? "Annan bil, \(Fmt.num(chosen!.kwh)) kWh" : "Annan bil")
                Spacer()
                if chosen?.isCustom == true { Image(systemName: "checkmark").foregroundStyle(Color.brand).accessibilityLabel("Vald") }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
    private func ask() {
        battery = Fmt.num(model.settings.battery)
        asking = true
    }

    private func row(_ car: Car, full: Bool) -> some View {
        Button { car.isCustom ? ask() : pick(car) } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(full ? car.name : car.model)
                    Text(["\(Fmt.num(car.kwh)) kWh", car.detail()].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
                if car.id == marked { Image(systemName: "checkmark").foregroundStyle(Color.brand).accessibilityLabel("Vald") }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

struct CarView: View {
    @Environment(AppModel.self) private var model
    let car: Car

    var body: some View {
        let s = model.settings, mine = s.car == car.id, use = car.mil * s.winter.use(car)
        let home = Charge(car: s.version(car), box: s.kw, own: s.ownPower, fees: s.fees, losses: s.losses, winter: s.winter, from: 20, to: 80)
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(car.name).font(.title.bold())
                    if !car.detail().isEmpty { Text(car.detail()).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                // Samma vänsterkant som raderna under. Utan marginal kapas texten av rutans rundade hörn.
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 8, leading: 20, bottom: 8, trailing: 20))
            }
            Section {
                LabeledContent("Räckvidd", value: "ca \(Fmt.num(car.kwh / use, 0)) mil")
                LabeledContent("Batteri", value: "\(Fmt.num(car.kwh)) kWh")
                LabeledContent("Förbrukning", value: "\(Fmt.num(use, 2)) kWh/mil")
            } footer: {
                Text(s.winter == .off ? "Cirkavärden vid blandad körning. Räckvidden är kortare på vintern." : s.winter.temperature == nil ? "Cirkavärden med vinterpåslaget \(s.winter.name.lowercased())." : "Cirkavärden vid \(s.winter.name).")
            }
            Section {
                LabeledContent("Hemma, 20–80 %", value: "ca " + Fmt.duration(home.hours))
                if let dc = car.dc { LabeledContent("Snabbladdning, 10–80 %", value: "ca \(dc) min") }
            } header: { Text("Laddtid") } footer: {
                Text((car.isCustom ? "Förbrukningen är en uppskattning. " : "") + "Hemma räknas med din laddbox. Bilen laddar med \(Fmt.num(home.power)) kW." + car.dcNote + (car.prel == true ? " Bilens uppgifter är preliminära." : ""))
            }
            Section {
                Button {
                    model.settings.choose(car.id)
                    model.tab = .charge
                } label: {
                    Text(mine ? "Det här är din valda bil" : s.myCars.contains(car.id) ? "Byt till den här bilen" : "Välj den här bilen").font(.headline).frame(maxWidth: .infinity)
                }
                .disabled(mine)
                if !s.myCars.isEmpty, s.myCars.count < Settings.maxCars, !s.myCars.contains(car.id) {
                    Button { model.settings.add(car.id); model.tab = .charge } label: { Text("Lägg till som en bil till").frame(maxWidth: .infinity) }
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.success, trigger: mine)
    }
}
