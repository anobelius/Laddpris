import SwiftUI

/// Visas första gången appen öppnas: först elområde, sedan bil. Valen sparas när båda stegen är klara.
struct WelcomeView: View {
    @Environment(AppModel.self) private var model
    @State private var step = 1
    @State private var area: Area?
    @State private var auto = false
    @State private var temperature: Int?
    @State private var car: Car?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                LogoMark(size: 28).foregroundStyle(Color.brand)
                Text("Elladda").rubrik(22, .title3).foregroundStyle(Color.ink)
                Spacer()
                ForEach(1..<3) { i in Capsule().fill(i <= step ? Color.brand : Color.track).frame(width: 26, height: 5) }
            }
            .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 12)
            .accessibilityElement(children: .ignore).accessibilityLabel("Elladda, steg \(step) av 2")
            if step == 1 { areas } else { cars }
        }
        .background(Color.bg)
        .safeAreaInset(edge: .bottom) {
            let ready = step == 1 ? area != nil : car != nil
            Button { if step == 1 { step = 2 } else { finish() } } label: {
                Text(step == 1 ? "Fortsätt" : "Visa när jag ska ladda")
            }
            .buttonStyle(MainButton())
            .disabled(!ready).padding(.horizontal, 24).padding(.vertical, 12)
            .background(Color.bg)
        }
        .animation(.snappy, value: step).animation(.snappy, value: area)
        .sensoryFeedback(.selection, trigger: area).sensoryFeedback(.selection, trigger: car?.id)
        #if DEBUG
        .onAppear {
            guard UserDefaults.standard.integer(forKey: "valkomst") == 2 else { return }
            area = .SE3; step = 2; car = Car.find("volvo-ex30-extended-range")
        }
        #endif
    }

    private var areas: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Var laddar du?").rubrik(34, .largeTitle).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                Text("Elpriset är olika i Sveriges fyra elområden. Välj ditt, så visar vi när det är billigast att ladda.").foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true).padding(.bottom, 12)
                ForEach(Area.allCases) { a in
                    let on = area == a
                    Button { model.place.cancel(); area = a; auto = false } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(a.city).rubrik(19, .headline).foregroundStyle(Color.ink)
                                Text(a.rawValue).font(.subheadline).foregroundStyle(Color.muted)
                            }
                            Spacer()
                            if let ore = model.price(a, at: .now) {
                                VStack(alignment: .trailing, spacing: 1) {
                                    Text(Fmt.ore(ore)).font(.body.weight(.semibold)).monospacedDigit().foregroundStyle(Color.ink)
                                    Text("just nu").font(.caption).foregroundStyle(Color.muted)
                                }
                            }
                            if on { Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(Color.brand) }
                        }
                        .padding(.horizontal, 20).padding(.vertical, 14).panel()
                        .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(on ? Color.brand : .clear, lineWidth: 2) }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                }
                Button { model.place.find { area = $0; temperature = $1; auto = true } } label: {
                    HStack(spacing: 8) {
                        if model.place.loading { ProgressView() } else { Image(systemName: auto ? "location.fill" : "location") }
                        Text(auto ? "Följer var du är" : "Hitta elområde och temperatur").fontWeight(.semibold)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain).foregroundStyle(Color.brand).disabled(model.place.loading)
                Text(model.place.message ?? "Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.").font(.footnote).foregroundStyle(Color.muted).frame(maxWidth: .infinity).multilineTextAlignment(.center)
            }
            .padding(.horizontal, 24).padding(.vertical, 16)
        }
        .scrollBounceBehavior(.basedOnSize)
        .task { await model.loadPriceTab() }
    }

    private var cars: some View {
        NavigationStack {
            CarList(chosen: car) { car = $0 }
                .navigationTitle("Vilken bil har du?").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .principal) { Text("Vilken bil kör du?").font(.rubrik(18, .headline)) }
                    ToolbarItem(placement: .cancellationAction) { Button("Tillbaka") { step = 1 } }
                    ToolbarItem(placement: .confirmationAction) { Button("Hoppa över") { car = nil; finish() } }
                }
        }
    }

    private func finish() {
        var s = model.settings
        s.area = area
        s.autoArea = auto
        if auto { s.found(temperature, use: true) }
        s.car = car?.id
        model.settings = s
        model.tab = .charge
        model.welcome = false
    }
}
