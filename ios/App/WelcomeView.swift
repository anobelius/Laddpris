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
                ForEach(1..<3) { i in Capsule().fill(i <= step ? Color.brand : Color(.systemGray4)).frame(width: 34, height: 5) }
            }
            .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 12)
            .accessibilityElement().accessibilityLabel("Steg \(step) av 2")
            if step == 1 { areas } else { cars }
        }
        .background(Color(.systemGroupedBackground))
        .safeAreaInset(edge: .bottom) {
            let ready = step == 1 ? area != nil : car != nil
            Button { if step == 1 { step = 2 } else { finish() } } label: {
                Text(step == 1 ? "Fortsätt" : "Visa när jag ska ladda").font(.headline).frame(maxWidth: .infinity, minHeight: 38)
            }
            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
            .foregroundStyle(ready ? Color(.systemBackground) : Color.secondary)
            .disabled(!ready).padding(.horizontal, 24).padding(.vertical, 12)
            .background(Color(.systemGroupedBackground))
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
                Text("Var laddar du?").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                Text("Elpriset skiljer sig mellan elområdena.").foregroundStyle(.secondary).padding(.bottom, 12)
                ForEach(Area.allCases) { a in
                    let on = area == a
                    Button { model.place.cancel(); area = a; auto = false } label: {
                        HStack {
                            Text("\(a.rawValue) \(a.city)").font(.headline).foregroundStyle(.primary)
                            Spacer()
                            if on { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.brand) }
                        }
                        .padding(20)
                        .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22, style: .continuous))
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
                Text(model.place.message ?? "Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.").font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity).multilineTextAlignment(.center)
            }
            .padding(.horizontal, 24).padding(.vertical, 16)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private var cars: some View {
        NavigationStack {
            CarList(chosen: car) { car = $0 }
                .navigationTitle("Vilken bil har du?").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .principal) { CarHeading().font(.headline) }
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
