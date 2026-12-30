import SwiftUI

private func hex(_ v: UInt32) -> UIColor {
    UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}
private func pair(_ light: UInt32, _ dark: UInt32) -> Color {
    Color(UIColor { $0.userInterfaceStyle == .dark ? hex(dark) : hex(light) })
}

/// Sajtens färger, med samma namn och värden som i style.css.
extension Color {
    static let bg = pair(0xf2f5f4, 0x07110f), card = pair(0xffffff, 0x111f1c)
    static let ink = pair(0x10211e, 0xf3f7f6), muted = pair(0x56635f, 0x9fb0ab)
    static let line = pair(0xdfe6e4, 0x2b3d38), track = pair(0xd5dddb, 0x3c504a), fill = pair(0xf2f5f4, 0x1c2d29)
    /// Den valda delen i en väljare.
    static let pill = pair(0xffffff, 0x48605a)
    static let brand = pair(0x0f766e, 0x2dd4bf), brandDark = pair(0x0b5952, 0x5eead4), brandSoft = pair(0xe6f4f2, 0x123330)
    /// Text och symboler på brand.
    static let onBrand = pair(0xffffff, 0x06302b)

    /// Rutan med svaret, den enda mörkgröna ytan på varje sida.
    static let djup = pair(0x0a3b36, 0x0c3f39), djupSvag = pair(0xa9cdc6, 0xa3cbc3), djupLinje = pair(0x24564f, 0x22574f)
    static let djupLjus = Color(hex(0x7fe8d3)), djupMork = Color(hex(0x06302b))

    /// Batteriet och reglagen: Apples gröna, som på sajten.
    static let cheap = Color(.systemGreen)
    static let cheapText = pair(0x137a4f, 0x3ccf8e), midText = pair(0xa34d06, 0xfbbf24), dearText = pair(0xc4262c, 0xff7a7e)
}

/// Rubriker, namn och stora siffror i Schibsted Grotesk, brödtext i telefonens eget typsnitt. Storleken följer telefonens textstorlek.
extension Font {
    static func rubrik(_ size: CGFloat, _ style: TextStyle = .title2, bold: Bool = true) -> Font {
        .custom(bold ? "SchibstedGrotesk-Bold" : "SchibstedGrotesk-SemiBold", size: size, relativeTo: style)
    }
}
extension View {
    /// Rubriktypsnittet med sajtens täta teckenavstånd.
    func rubrik(_ size: CGFloat, _ style: Font.TextStyle = .title2, bold: Bool = true) -> some View {
        font(.rubrik(size, style, bold: bold)).tracking(size * -0.025)
    }
}

/// Sajtens logga: en ring som nästan är full och en blixt.
struct LogoMark: View {
    var size: CGFloat = 26
    var body: some View {
        ZStack {
            Circle().stroke(lineWidth: size * 3 / 32).opacity(0.25)
            Circle().trim(from: 0, to: 0.8).stroke(style: StrokeStyle(lineWidth: size * 3 / 32, lineCap: .round)).rotationEffect(.degrees(-90))
            Bolt().fill()
            Bolt().stroke(style: StrokeStyle(lineWidth: size * 1.6 / 32, lineJoin: .round))
        }
        .padding(size * 1.5 / 32).frame(width: size, height: size).accessibilityHidden(true)
    }
    private struct Bolt: Shape {
        func path(in r: CGRect) -> Path {
            let points = [(18.5, 3.5), (7.5, 18.0), (14.5, 18.0), (13.0, 28.5), (24.5, 14.0), (17.3, 14.0)]
            let k = r.width / 29 * 0.54
            var p = Path()
            p.addLines(points.map { CGPoint(x: r.midX + ($0.0 - 16) * k, y: r.midY + ($0.1 - 16) * k) })
            p.closeSubpath()
            return p
        }
    }
}
