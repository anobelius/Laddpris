import MapKit

/// Grupperar stationerna för en viss zoomnivå. MapKits egen gruppering låste kartan i flera sekunder med 3 500 nålar.
struct StationGroup {
    let members: [Station]
    let center: MKMapPoint
    let key: String
}

struct StationGroups {
    /// Minsta avstånd på skärmen mellan två grupper är ungefär hälften av det här.
    private static let spacing = 88.0
    private let points: [(station: Station, point: MKMapPoint)]
    private var levels: [Int: [StationGroup]] = [:]

    init(_ stations: [Station]) { points = stations.map { ($0, MKMapPoint($0.coordinate)) } }

    /// scale är antalet kartpunkter per punkt på skärmen.
    static func level(scale: Double) -> Int { scale.isFinite && scale > 0 ? min(20, max(0, Int(log2(scale).rounded(.down)))) : 20 }

    /// Räknas ut en gång per nivå, så att grupperna ligger still när man drar i kartan.
    mutating func at(_ level: Int) -> [StationGroup] {
        if let done = levels[level] { return done }
        let radius = pow(2, Double(level)) * Self.spacing
        struct Cell: Hashable { let x, y: Int }
        func cell(_ p: MKMapPoint) -> Cell { Cell(x: Int(p.x / radius), y: Int(p.y / radius)) }
        let cells = Dictionary(grouping: points.indices) { cell(points[$0].point) }
        var taken = [Bool](repeating: false, count: points.count), out: [StationGroup] = []
        for i in points.indices where !taken[i] {
            let p = points[i].point, c = cell(p)
            var members: [Int] = []
            for x in c.x - 1...c.x + 1 {
                for y in c.y - 1...c.y + 1 {
                    for j in cells[Cell(x: x, y: y)] ?? [] where !taken[j] {
                        let q = points[j].point
                        if hypot(q.x - p.x, q.y - p.y) < radius { taken[j] = true; members.append(j) }
                    }
                }
            }
            let n = Double(members.count)
            let center = MKMapPoint(x: members.reduce(0) { $0 + points[$1].point.x } / n, y: members.reduce(0) { $0 + points[$1].point.y } / n)
            let id = points[i].station.id
            out.append(StationGroup(members: members.map { points[$0].station }, center: center, key: members.count == 1 ? id : "\(level) \(members.count) \(id)"))
        }
        levels[level] = out
        return out
    }
}
