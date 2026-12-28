import SwiftUI

extension Color {
    /// Knappar, val och flikrad: svart i ljust läge och vitt i mörkt.
    static let brand = Color(UIColor { $0.userInterfaceStyle == .dark ? .white : UIColor(white: 17 / 255, alpha: 1) })
    /// Grönt betyder alltid den billiga tiden, i text och graf.
    static let cheap = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 69 / 255, green: 189 / 255, blue: 130 / 255, alpha: 1) : UIColor(red: 26 / 255, green: 132 / 255, blue: 80 / 255, alpha: 1) })
}
