import Foundation

/// Bilarnas bilder från sajten. De ligger i appen, så att de syns direkt och utan nät.
enum CarImage {
    static func url(_ name: String) -> URL? { Bundle.main.url(forResource: name, withExtension: "webp") }
}
