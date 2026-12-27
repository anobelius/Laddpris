import SwiftUI

/// Visas första gången appen öppnas, innan man har valt elområde.
struct WelcomeView: View {
    @Environment(AppModel.self) private var model
    @State private var choice: Area?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Var laddar du?").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                Text("Elpriset skiljer sig mellan elområdena.").foregroundStyle(.secondary).padding(.bottom, 12)
                ForEach(Area.allCases) { area in
                    let on = choice == area
                    Button { choice = area } label: {
                        HStack {
                            Text("\(area.rawValue) \(area.city)").font(.headline).foregroundStyle(.primary)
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
            }
            .padding(.horizontal, 24).padding(.top, 56).padding(.bottom, 24)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) {
            Button { model.settings.area = choice } label: { Text("Fortsätt").font(.headline).frame(maxWidth: .infinity, minHeight: 38) }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                .foregroundStyle(choice == nil ? Color.secondary : Color(.systemBackground))
                .disabled(choice == nil).padding(.horizontal, 24).padding(.vertical, 12)
        }
        .background(Color(.systemGroupedBackground))
        .animation(.snappy, value: choice)
        .sensoryFeedback(.selection, trigger: choice)
        #if DEBUG
        .onAppear { if UserDefaults.standard.integer(forKey: "valkomst") == 2 { choice = .SE3 } }
        #endif
    }
}
