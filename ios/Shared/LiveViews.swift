import SwiftUI

/// Rutan på låsskärmen. Den kan inte räkna upp kronor på egen hand, så den visar vad hela laddningen kostar.
struct LiveCard: View {
    let charge: ChargeAttributes
    let cost: Double
    let done: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label(charge.car, systemImage: "bolt.fill").foregroundStyle(Color.djupLjus).lineLimit(1)
                Spacer(minLength: 12)
                Text("Beräknat").foregroundStyle(Color.djupSvag)
            }
            .font(.caption.weight(.semibold))
            HStack(alignment: .firstTextBaseline) {
                Text(done ? "Klar" : charge.when).font(.rubrik(28, .title)).lineLimit(1).minimumScaleFactor(0.6)
                Spacer(minLength: 12)
                Text(Fmt.kr(cost)).font(.rubrik(28, .title)).lineLimit(1).fixedSize()
            }
            .monospacedDigit()
            LiveBar(charge: charge, done: done)
        }
        .foregroundStyle(.white)
        .accessibilityElement(children: .combine)
    }
}

/// "20 % ▬▬▬ 80 %". Stapeln fylls på av telefonen medan bilen laddar.
struct LiveBar: View {
    let charge: ChargeAttributes
    let done: Bool
    var body: some View {
        HStack(spacing: 10) {
            Text("\(Int(charge.from)) %")
            if done { ProgressView(value: 1).tint(.cheap) }
            else { ProgressView(timerInterval: charge.start...charge.end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }.tint(.cheap) }
            Text("\(Int(charge.to)) %")
        }
        .font(.subheadline.weight(.semibold)).monospacedDigit()
    }
}

extension ChargeAttributes {
    var when: String { later ? "\(Day.clock(start))–\(Day.clock(Fmt.end(end, from: start)))" : "Klar kl.\u{a0}\(Day.clock(Fmt.end(end, from: start)))" }
}
