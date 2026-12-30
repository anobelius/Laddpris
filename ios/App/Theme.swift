import SafariServices
import SwiftUI

/// Vit (eller mörkgrön) ruta med sajtens rundning och tunna kant.
struct Card<Content: View>: View {
    var vertical: CGFloat = 20
    var spacing: CGFloat = 12
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: spacing) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, vertical)
            .panel()
    }
}

extension View {
    func panel(_ radius: CGFloat = 22) -> some View {
        background(Color.card, in: .rect(cornerRadius: radius, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color.line.opacity(0.7), lineWidth: 1).allowsHitTesting(false) }
    }
    /// Sida utan navigationsrad: innehållet rullar in under en hel yta bakom klockan.
    func page() -> some View {
        background(Color.bg)
            .toolbar(.hidden, for: .navigationBar)
            .overlay(alignment: .top) { Color.clear.frame(height: 0).background(Color.bg) }
    }
    /// Förklarande text.
    func note() -> some View { font(.footnote).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
}

/// Rubriken överst på en flik.
struct PageTitle<Trailing: View>: View {
    let title: String
    var soft = ""
    @ViewBuilder var trailing: Trailing
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            (Text(title) + Text(soft.isEmpty ? "" : " " + soft).foregroundStyle(Color.muted))
                .rubrik(30, .largeTitle).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(0.6).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            trailing
        }
        .padding(.top, 14).padding(.bottom, 4).padding(.horizontal, 4)
    }
}
extension PageTitle where Trailing == EmptyView {
    init(title: String, soft: String = "") { self.init(title: title, soft: soft) { EmptyView() } }
}

struct CardTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).rubrik(19, .headline).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
    }
}

/// Den viktigaste knappen. deep: på den mörkgröna rutan.
struct MainButton: ButtonStyle {
    var deep = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.headline).multilineTextAlignment(.center).frame(maxWidth: .infinity, minHeight: 34).padding(.vertical, 8).padding(.horizontal, 16)
            .foregroundStyle(!enabled ? Color.muted : deep ? Color(red: 10 / 255, green: 59 / 255, blue: 54 / 255) : .onBrand)
            .background(!enabled ? Color.track : deep ? .white : .brand, in: .capsule)
            .contentShape(.capsule).opacity(c.isPressed ? 0.75 : 1).scaleEffect(c.isPressed ? 0.985 : 1)
            .animation(.snappy(duration: 0.15), value: c.isPressed)
    }
}

/// Knappen som inte är viktigast.
struct QuietButton: ButtonStyle {
    var deep = false
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.headline).multilineTextAlignment(.center).frame(maxWidth: .infinity, minHeight: 34).padding(.vertical, 8).padding(.horizontal, 16)
            .foregroundStyle(deep ? Color.white : .brandDark)
            .background(deep ? Color.djupLinje : .brandSoft, in: .capsule)
            .contentShape(.capsule).opacity(c.isPressed ? 0.7 : 1)
    }
}

/// Liten textknapp med en yta som är lätt att träffa.
struct TextButton: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.subheadline.weight(.semibold)).foregroundStyle(Color.brand).frame(minHeight: 44).contentShape(.rect).opacity(c.isPressed ? 0.6 : 1)
    }
}

/// Sajtens väljare: en grå list där den valda delen är en vit platta.
struct Segments<Value: Hashable>: View {
    let label: String
    let items: [(Value, String)]
    @Binding var value: Value
    @Namespace private var space
    var body: some View {
        HStack(spacing: 2) {
            ForEach(items, id: \.0) { v, text in
                let on = v == value
                Button { withAnimation(.snappy(duration: 0.25)) { value = v } } label: {
                    Text(text).font(.subheadline.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                        .foregroundStyle(on ? Color.ink : .muted)
                        .frame(maxWidth: .infinity, minHeight: 40).padding(.horizontal, 4)
                        .background { if on { RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.pill).shadow(color: .black.opacity(0.1), radius: 2, y: 1).matchedGeometryEffect(id: "vald", in: space) } }
                        .contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3).background(Color.fill, in: .rect(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .contain).accessibilityLabel(label)
        .sensoryFeedback(.selection, trigger: value)
    }
}

/// En utfällbar förklaring.
struct More<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content
    @State private var open = UserDefaults.standard.bool(forKey: "oppet")
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Text(title)
                    Image(systemName: "chevron.down").font(.caption.weight(.bold)).rotationEffect(.degrees(open ? 180 : 0)).accessibilityHidden(true)
                }
            }
            .buttonStyle(TextButton()).accessibilityValue(open ? "Öppen" : "Stängd")
            if open { content.transition(.opacity) }
        }
    }
}

/// Pris, tid eller annat mått med en liten rubrik.
struct Stat: View {
    let title, value: String
    var unit = "", detail = ""
    var color: Color = .ink
    var body: some View {
        VStack(spacing: 2) {
            Text(title).font(.caption).foregroundStyle(Color.muted)
            (Text(value).font(.rubrik(22, .title2)) + Text(unit.isEmpty ? "" : "\u{a0}" + unit).font(.rubrik(14, .footnote, bold: false)))
                .foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6)
            if !detail.isEmpty { Text(detail).font(.caption2).foregroundStyle(Color.muted).lineLimit(1).minimumScaleFactor(0.7) }
        }
        .frame(maxWidth: .infinity).accessibilityElement(children: .combine)
    }
}

/// En rad i jämförelserna: namn, belopp och en stapel.
struct CompareRow: View {
    let title, value, text: String
    /// Stapelns längd, från 0 till 1. nil = ingen stapel.
    var part: Double?
    var best = false
    var tags: [String] = []
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.ink)
                Spacer(minLength: 4)
                Text(value).rubrik(18, .headline).foregroundStyle(best ? Color.brand : .ink).lineLimit(1).fixedSize()
            }
            if !tags.isEmpty {
                HStack(spacing: 6) {
                    ForEach(tags, id: \.self) { t in
                        let strong = t == "Billigast"
                        Text(t).font(.caption2.weight(.bold)).padding(.horizontal, 8).padding(.vertical, 3)
                            .foregroundStyle(strong ? Color.onBrand : .brandDark).background(strong ? Color.brand : .brandSoft, in: .capsule)
                    }
                }
            }
            Text(text).font(.caption).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            if let part {
                GeometryReader { g in
                    Capsule().fill(Color.fill)
                    Capsule().fill(best ? Color.brand : Color.muted.opacity(0.75)).frame(width: max(6, g.size.width * min(1, max(0, part))))
                }
                .frame(height: 6).accessibilityHidden(true)
            }
        }
        .padding(.vertical, 12).accessibilityElement(children: .combine)
    }
}

/// Bilens bild. Bilderna är genomskinliga och ligger direkt på bakgrunden, som på sajten.
struct CarPicture: View {
    let name: String?
    var small = false
    private static let cache = NSCache<NSString, UIImage>()
    var body: some View {
        if let image = Self.load(name, small: small) {
            Image(uiImage: image).resizable().interpolation(.high).aspectRatio(contentMode: .fit).accessibilityHidden(true)
        } else {
            Image(systemName: "car.side").resizable().aspectRatio(contentMode: .fit).fontWeight(.ultraLight).foregroundStyle(Color.track).padding(small ? 6 : 18).aspectRatio(2.4, contentMode: .fit).accessibilityHidden(true)
        }
    }
    private static func load(_ name: String?, small: Bool) -> UIImage? {
        guard let name else { return nil }
        let key = name + (small ? "-liten" : "")
        if let hit = cache.object(forKey: key as NSString) { return hit }
        guard let url = CarImage.url(key), let image = UIImage(contentsOfFile: url.path) else { return nil }
        cache.setObject(image, forKey: key as NSString)
        return image
    }
}

/// Sidor på elladda.nu öppnas inne i appen.
struct WebPage: Identifiable { let url: URL; var id: URL { url } }
struct Safari: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        let c = SFSafariViewController(url: url)
        c.preferredControlTintColor = UIColor(Color.brand)
        return c
    }
    func updateUIViewController(_ c: SFSafariViewController, context: Context) {}
}
enum Site {
    static func url(_ path: String) -> URL { URL(string: "https://www.elladda.nu/" + path)! }
    static let guides = [("Så laddar du billigast", "guide"), ("Välja elavtal", "elavtal-elbil"), ("Effektavgift", "effektavgift"), ("Laddbox", "laddbox"),
                         ("Snabbladdning", "snabbladdning"), ("Ladda i bostadsrätt", "ladda-bostadsratt"), ("Elbil på vintern", "elbil-vinter"), ("Elbil eller bensinbil?", "elbil-eller-bensinbil")]
}
