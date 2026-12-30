import SwiftUI

/// Alla elbilar med bild, sorterade efter märke.
struct CarsView: View {
    @State private var path: [Car] = []
    var body: some View {
        NavigationStack(path: $path) {
            CarList(title: true) { path.append($0) }
                .page()
                .navigationTitle("Bilar")
                .navigationDestination(for: Car.self) { CarView(car: $0) }
                #if DEBUG
                .onAppear { if path.isEmpty, let c = Car.find(UserDefaults.standard.string(forKey: "visa")) { path = [c] } }
                #endif
        }
    }
}

struct CarList: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var asking = false
    @State private var battery = ""
    @State private var open: Set<String> = UserDefaults.standard.bool(forKey: "oppet") ? Set(CarList.brands.suffix(2).map(\.name)) : []
    @FocusState private var searching: Bool
    /// Med rubrik på fliken Bilar. I bladen står rubriken i navigationsraden.
    var title = false
    /// Bilen som är markerad i välkomstskärmen, innan valet är sparat.
    var chosen: Car?
    let pick: (Car) -> Void
    private var marked: String? { chosen?.id ?? model.settings.car }

    private static let brands: [(name: String, cars: [Car])] = Dictionary(grouping: Car.all, by: \.brand)
        .sorted { $0.key.compare($1.key, locale: Locale(identifier: "sv_SE")) == .orderedAscending }.map { ($0.key, $0.value) }
    private static let popular = Car.all.filter { $0.popular == true }

    var body: some View {
        let hits = query.isEmpty ? [] : Car.search(query, in: Car.all)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if title { PageTitle(title: "Bil.", soft: "Vilken kör du?") }
                search
                if query.isEmpty {
                    let mine = model.settings.myCars.compactMap { model.settings.find($0) }
                    if !mine.isEmpty {
                        heading(mine.count > 1 ? "Dina bilar" : "Din bil")
                        rows(mine, full: true)
                    }
                    heading("Populärast")
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) { ForEach(Self.popular) { tile($0) } }
                    heading("Alla märken")
                    VStack(spacing: 0) {
                        ForEach(Self.brands, id: \.name) { b in
                            if b.name != Self.brands.first?.name { Divider().overlay(Color.line).padding(.leading, 20) }
                            brand(b.name, b.cars)
                        }
                    }
                    .panel()
                    other
                    Text("Batteristorleken är den del som går att använda. Årtalen är ungefär när bilen har gått att köpa i Europa.\nBilderna är AI-genererade illustrationer.").note().padding(.horizontal, 4).padding(.top, 4)
                } else if hits.isEmpty {
                    VStack(spacing: 6) {
                        Text("Ingen bil hittades").rubrik(20, .headline).foregroundStyle(Color.ink)
                        Text("Prova bara modellen, till exempel EX30, eller ange batteriets storlek själv.").font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 36).padding(.horizontal, 24)
                    other
                } else {
                    Text("\(hits.count) \(hits.count == 1 ? "bil" : "bilar")").font(.footnote).foregroundStyle(Color.muted).padding(.horizontal, 4)
                    // Var för sig i den lata listan, så att en bred sökning inte ritar alla bilar på en gång.
                    ForEach(hits) { row($0, full: true).panel(18) }
                    other
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        #if DEBUG
        .defaultScrollAnchor(UserDefaults.standard.bool(forKey: "oppet") ? .bottom : .top)
        #endif
        .background(Color.bg)
        .scrollDismissesKeyboard(.immediately)
        .alert("Annan bil", isPresented: $asking) {
            TextField("60", text: $battery).keyboardType(.decimalPad)
            Button("Avbryt", role: .cancel) {}
            Button("Klar") {
                guard let kwh = Double(battery.replacingOccurrences(of: ",", with: ".")), kwh > 0 else { return }
                model.settings.battery = min(250, max(5, kwh))
                pick(.custom(kwh: model.settings.battery))
            }
        } message: { Text("Hur stort är batteriet, i kWh?") }
    }

    private var search: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(Color.muted).accessibilityHidden(true)
            TextField("Sök bland \(Car.all.count) elbilar", text: $query).focused($searching).submitLabel(.search).autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = ""; searching = true } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted).frame(width: 44, height: 44) }
                    .buttonStyle(.plain).accessibilityLabel("Rensa").padding(.trailing, -14)
            }
        }
        .padding(.horizontal, 16).frame(minHeight: 50).panel(16).contentShape(.rect).onTapGesture { searching = true }.padding(.top, title ? 4 : 12)
    }
    private func heading(_ text: String) -> some View {
        Text(text).rubrik(19, .headline).foregroundStyle(Color.ink).padding(.horizontal, 4).padding(.top, 14).accessibilityAddTraits(.isHeader)
    }

    /// Ett märke som fälls ut till sina bilar.
    @ViewBuilder private func brand(_ name: String, _ cars: [Car]) -> some View {
        let on = open.contains(name)
        Button { withAnimation(.snappy(duration: 0.25)) { if on { open.remove(name) } else { open.insert(name) } } } label: {
            HStack(spacing: 10) {
                Text(name).font(.body.weight(.semibold)).foregroundStyle(Color.ink)
                Spacer()
                Text("\(cars.count) \(cars.count == 1 ? "bil" : "bilar")").font(.subheadline).foregroundStyle(Color.muted)
                Image(systemName: "chevron.down").font(.footnote.weight(.bold)).foregroundStyle(Color.brand).rotationEffect(.degrees(on ? 180 : 0)).accessibilityHidden(true)
            }
            .padding(.horizontal, 20).frame(minHeight: 54).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityValue(on ? "Öppen" : "Stängd")
        if on { LazyVStack(spacing: 0) { ForEach(cars) { row($0, full: false) } }.padding(.bottom, 6) }
    }

    private func rows(_ cars: [Car], full: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(cars) { c in
                if c.id != cars.first?.id { Divider().overlay(Color.line).padding(.leading, 20) }
                row(c, full: full)
            }
        }
        .panel(18)
    }
    private func row(_ car: Car, full: Bool) -> some View {
        Button { car.isCustom ? ask() : pick(car) } label: {
            HStack(spacing: 14) {
                CarPicture(name: car.bild, small: true).frame(width: 84, height: 35)
                VStack(alignment: .leading, spacing: 2) {
                    Text(full ? car.name : car.model).font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                    Text(["\(Fmt.num(car.kwh)) kWh", car.detail()].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Color.muted)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if car.id == marked { Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(Color.brand).accessibilityLabel("Vald") }
            }
            .padding(.horizontal, 16).padding(.vertical, 11).frame(minHeight: 58).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityElement(children: .combine)
    }
    private func tile(_ car: Car) -> some View {
        Button { pick(car) } label: {
            VStack(alignment: .leading, spacing: 2) {
                CarPicture(name: car.bild).frame(maxWidth: .infinity).padding(.bottom, 6)
                Text(car.brand).font(.caption).foregroundStyle(Color.muted)
                Text(car.model).font(.rubrik(15, .subheadline)).foregroundStyle(Color.ink).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 2)
                HStack {
                    Text("\(Fmt.num(car.kwh)) kWh").font(.footnote.weight(.medium)).foregroundStyle(Color.brand)
                    Spacer()
                    if car.id == marked { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.brand).accessibilityLabel("Vald") }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(14).panel(18)
            .overlay { if chosen?.id == car.id { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.brand, lineWidth: 2) } }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityElement(children: .combine)
    }

    private var other: some View {
        Button { ask() } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(chosen?.isCustom == true ? "Annan bil, \(Fmt.num(chosen!.kwh)) kWh" : "Annan bil").font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                    Text("Saknas din bil? Ange batteriets storlek själv.").font(.footnote).foregroundStyle(Color.muted)
                }
                Spacer()
                if chosen?.isCustom == true { Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(Color.brand).accessibilityLabel("Vald") }
                else { Image(systemName: "chevron.right").font(.footnote.weight(.bold)).foregroundStyle(Color.brand).accessibilityHidden(true) }
            }
            .padding(.horizontal, 20).padding(.vertical, 14).panel(18).contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
    private func ask() {
        battery = Fmt.num(model.settings.battery)
        asking = true
    }
}

struct CarView: View {
    @Environment(AppModel.self) private var model
    let car: Car
    /// Bilden som visas, när bilen har haft flera utseenden.
    @State private var look: String?

    var body: some View {
        let s = model.settings, use = car.mil * s.winter.use(car), range = car.kwh / use
        ScrollView {
            VStack(spacing: 14) {
                VStack(spacing: 4) {
                    if !car.brand.isEmpty { Text(car.brand).font(.subheadline.weight(.semibold)).foregroundStyle(Color.brand) }
                    Text(car.model).rubrik(30, .largeTitle).foregroundStyle(Color.ink).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    Text([car.detail(), car.sweden].filter { !$0.isEmpty }.joined(separator: "\n")).font(.subheadline).foregroundStyle(Color.muted).multilineTextAlignment(.center)
                    CarPicture(name: look ?? car.bild).frame(maxWidth: 360).padding(.top, 8)
                    if car.bild != nil { Text("AI-genererad illustration" + (look == nil ? car.bildAr.map { ", " + $0 } ?? "" : "")).font(.caption2).foregroundStyle(Color.muted) }
                    looks
                }
                HStack(alignment: .top) {
                    Stat(title: "Räckvidd", value: Fmt.num(range, 0), unit: "mil")
                    Stat(title: "Batteri", value: Fmt.num(car.kwh), unit: "kWh")
                    Stat(title: "Förbrukning", value: Fmt.num(use, 2), unit: "kWh/mil")
                }
                .padding(.vertical, 4)
                Text("Cirkavärden \(s.winter == .off ? "vid blandad körning" : s.winter.temperature == nil ? "med vinterpåslaget \(s.winter.name.lowercased())" : "vid \(s.winter.name)"). \(Fmt.num(range * 0.8, 0)) mil vid 80 % batteri, \(Fmt.num(range * 0.6, 0)) mil från 80 till 20 %.\(car.isCustom ? " Förbrukningen är en uppskattning." : "")\(car.prel == true ? " Bilens uppgifter är preliminära." : "")")
                    .note().multilineTextAlignment(.center).padding(.horizontal, 12)
                today
                times
            }
            .padding(.horizontal, 16).padding(.bottom, 24)
        }
        .background(Color.bg)
        .navigationTitle(car.name).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .principal) { Text("") } }
        .safeAreaInset(edge: .bottom, spacing: 0) { buttons }
        .sensoryFeedback(.success, trigger: s.car == car.id)
    }

    /// Samma bil före och efter en ansiktslyftning.
    @ViewBuilder private var looks: some View {
        if let first = car.bild, let more = car.andra?.filter({ $0.count > 1 }), !more.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([["Nyast", first]] + more, id: \.[1]) { l in
                        let on = (look ?? first) == l[1]
                        Button { withAnimation(.easeInOut(duration: 0.2)) { look = l[1] == first ? nil : l[1] } } label: {
                            VStack(spacing: 4) {
                                CarPicture(name: l[1], small: true).frame(width: 84, height: 35)
                                Text(l[1] == first ? car.bildAr.map { $0.replacingOccurrences(of: "modellen ", with: "").capitalizedFirst } ?? "Vald bild" : l[0]).font(.caption2.weight(.medium)).foregroundStyle(on ? Color.ink : .muted)
                            }
                            .padding(8).background(Color.card, in: .rect(cornerRadius: 14, style: .continuous))
                            .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(on ? Color.brand : .line, lineWidth: on ? 2 : 1) }
                        }
                        .buttonStyle(.plain).accessibilityLabel("Bild: " + l[0]).accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 2).padding(.vertical, 6)
            }
            .frame(maxWidth: CGFloat(more.count + 1) * 108)
        }
    }

    /// Vad laddningen kostar i dag, med dina val.
    @ViewBuilder private var today: some View {
        if let prices = model.prices, !prices.slots.isEmpty {
            TimelineView(.everyMinute) { t in
                let s = settings, plan = Plan(car: car, settings: s, prices: prices, now: t.date)
                let flat = s.contract == .hour ? nil : s.contractPrice(model.month, prices: prices, now: t.date).map { plan.charge.energy * $0 + (plan.best?.extra ?? 0) }
                if let cost = flat ?? (s.contract == .hour ? plan.best?.cost : nil) {
                    Deep {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Ladda från 20 till 80 %").font(.subheadline.weight(.medium)).foregroundStyle(Color.djupSvag)
                            BigCost(cost: cost)
                            Text(flat != nil ? "med ditt \(s.contract.name.lowercased()) och avgifter" : "med moms och avgifter").font(.subheadline).foregroundStyle(Color.djupSvag)
                        }
                        if flat == nil, let best = plan.best {
                            Text("Billigast " + (plan.span.map { Fmt.span($0, now: t.date) } ?? Fmt.run(best, now: t.date)).replacingOccurrences(of: "kl. ", with: "kl.\u{a0}")).font(.subheadline.weight(.semibold)).foregroundStyle(Color.djupLjus)
                        }
                    }
                }
            }
        }
    }
    private var settings: Settings { var s = model.settings; s.from = 20; s.to = 80; s.car = car.id; return s }

    private var times: some View {
        let s = model.settings
        func hours(_ box: Double, own: Bool = false, to: Double) -> String { Fmt.duration(Charge(car: car, box: box, own: own, fees: 0, losses: s.losses, winter: s.winter, from: to == 100 ? 0 : 20, to: to).hours) }
        var list: [(String, Double, Bool)] = [("Vanligt uttag", 2.3, false), ("Laddbox 1-fas 16 A", 3.7, false), ("Laddbox 3-fas 16 A", 11, false)]
        if let alt = car.acAlt, alt > 11 { list.append(("Med \(Fmt.num(alt)) kW-laddare", alt, true)) } else if (car.ac ?? 0) > 11 { list.append(("Laddbox 3-fas 32 A", 22, false)) }
        return Card {
            CardTitle("Laddtid hemma")
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 0) {
                GridRow { Text("Laddning"); Text("20–80 %").gridColumnAlignment(.trailing); Text("0–100 %").gridColumnAlignment(.trailing) }.font(.caption.weight(.semibold)).foregroundStyle(Color.muted).padding(.bottom, 8)
                ForEach(list, id: \.0) { name, box, own in
                    Divider().overlay(Color.line)
                    GridRow {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(name).font(.subheadline.weight(.medium)).foregroundStyle(Color.ink)
                            Text("\(Fmt.num(Charge.power(box: box, car: car, own: own))) kW").font(.caption).foregroundStyle(Color.muted)
                        }
                        Text(hours(box, own: own, to: 80)).font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                        Text(hours(box, own: own, to: 100)).font(.subheadline).foregroundStyle(Color.ink)
                    }
                    .monospacedDigit().padding(.vertical, 9)
                }
            }
            if let dc = car.dc {
                Divider().overlay(Color.line)
                HStack { Text("Snabbladdning, 10–80 %").font(.subheadline.weight(.medium)); Spacer(); Text("ca \(dc) min").font(.subheadline.weight(.semibold)) }.foregroundStyle(Color.ink)
            }
            Text(((car.acKan.map { "Bilen kan ha en laddare på \(Fmt.num($0)) kW. " } ?? "") + "Ungefärliga tider. Ladda inte regelbundet i ett vanligt uttag, Elsäkerhetsverket avråder från det.") + car.dcNote).note()
        }
    }

    private var buttons: some View {
        let s = model.settings, mine = s.car == car.id
        return HStack(spacing: 10) {
            if mine {
                Label("Det här är din valda bil", systemImage: "checkmark.circle.fill").font(.headline).foregroundStyle(Color.brand).frame(maxWidth: .infinity, minHeight: 50)
            } else {
                Button(s.myCars.contains(car.id) ? "Byt till den här bilen" : "Välj bilen") { model.settings.choose(car.id); model.tab = .charge }.buttonStyle(MainButton())
                if !s.myCars.isEmpty, s.myCars.count < Settings.maxCars, !s.myCars.contains(car.id) {
                    Button("Lägg till") { model.settings.add(car.id); model.tab = .charge }.buttonStyle(QuietButton()).fixedSize(horizontal: true, vertical: false)
                        .accessibilityHint("Behåller din nuvarande bil också")
                }
            }
        }
        .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 8)
        .background(Color.bg.shadow(.drop(color: .black.opacity(0.06), radius: 8, y: -4)))
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
