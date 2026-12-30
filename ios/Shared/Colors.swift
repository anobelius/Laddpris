import SwiftUI

extension Color {
    /// Knappar, bockar och flikrad: svart i ljust läge och vitt i mörkt.
    static let brand = Color(UIColor { $0.userInterfaceStyle == .dark ? .white : UIColor(white: 17 / 255, alpha: 1) })
    /// Samma gröna som Apples reglage: billig tid, batteriet och det som är på.
    static let cheap = Color(.systemGreen)
    /// Grön och röd text, mörkare i ljust läge så att den går att läsa.
    static let cheapText = Color(UIColor { $0.userInterfaceStyle == .dark ? .systemGreen : UIColor(red: 28 / 255, green: 125 / 255, blue: 52 / 255, alpha: 1) })
    static let dearText = Color(UIColor { $0.userInterfaceStyle == .dark ? .systemRed : UIColor(red: 196 / 255, green: 30 / 255, blue: 38 / 255, alpha: 1) })
    /// Det man själv har ställt in: elområdet och reglagen i Inställningar.
    static let choice = Color(red: 0, green: 0.42, blue: 0.95)
}
