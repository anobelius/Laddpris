import SwiftUI

extension Color {
    /// Elladdas gröna färg, ljusare i mörkt läge.
    static let brand = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 45 / 255, green: 212 / 255, blue: 191 / 255, alpha: 1) : UIColor(red: 15 / 255, green: 118 / 255, blue: 110 / 255, alpha: 1) })
    /// Den billiga tiden i grafen.
    static let cheap = Color(red: 34 / 255, green: 160 / 255, blue: 107 / 255)
}
