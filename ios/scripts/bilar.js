// Skriver ios/Shared/cars.json (bilarna från cars.js, utan bilder) och ios/Tests/facit.json:
// uträkningar gjorda med sajtens egen kod i app.js, som appens Swift-kod ska ge samma svar som.
// Kör: node ios/scripts/bilar.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const R = path.join(__dirname, "..", "..") + "/", I = R + "ios/";
const src = fs.readFileSync(R + "cars.js", "utf8"), win = {};
vm.runInNewContext(src, { window: win });
const CARS = win.VOLTLADD_CARS;
const falt = ["id", "brand", "fran", "till", "kwh", "mil", "ac", "fas", "enfas", "dc", "vp", "popular", "prel", "drift"];
const rows = CARS.map((c) => {
  const o = { name: win.voltladdName(c, true), extra: win.voltladdExtra(c) };
  falt.forEach((k) => { if (c[k] !== undefined) o[k] = c[k]; });
  return JSON.stringify(o);
});
fs.writeFileSync(I + "Shared/cars.json", "[\n" + rows.join(",\n") + "\n]\n");

// Räknefunktionerna klipps ut ur app.js, så att facit alltid är det som sajten visar.
const app = fs.readFileSync(R + "app.js", "utf8");
const fn = (name) => {
  const a = app.indexOf("\n  function " + name + "(");
  if (a < 0) throw new Error("Saknas i app.js: " + name);
  const line = app.slice(a + 1, app.indexOf("\n", a + 1));
  return /\}\s*(\/\/.*)?$/.test(line) ? line : app.slice(a + 1, app.indexOf("\n  }\n", a) + 4);
};
const names = ["stockholmDate", "addDays", "hm", "hourOf", "shownEnd", "endAt", "kr", "krHel", "wholeMinutes", "duration", "num",
  "carPower", "effectivePrice", "simulate", "cheapestRun", "cheapSpan", "extraKr", "spanText"];
const NOW = { t: 0 };
const FakeDate = class extends Date { constructor(...a) { a.length ? super(...a) : super(NOW.t); } static now() { return NOW.t; } };
const ctx = { Date: FakeDate, Intl, Math, Number, String, out: {} };
vm.runInNewContext('var TZ = "Europe/Stockholm", SPAN_ORE = 3;\n' + names.concat("dayWord").map(fn).join("\n") +
  "\n" + names.map((n) => `out.${n} = ${n};`).join(""), ctx);
const F = ctx.out;

// Påhittade men verklighetstrogna priser: fasta tal, så att facit blir detsamma varje gång.
function dygn(datum, offset, form) {
  return Array.from({ length: 96 }, (_, i) => {
    const h = i / 4, base = form === "platt" ? .4 : form === "minus" ? .25 * Math.sin(h / 24 * 6.283 - 1.2) - .05 :
      .35 + .3 * Math.sin(h / 24 * 12.566 - 1.9) + .25 * Math.sin(h / 24 * 6.283 - 2);
    return { start: Date.parse(datum + "T00:00:00" + offset) + i * 9e5, spot: +(base + ((i * 7919) % 13) / 400).toFixed(5) };
  });
}
const serier = [
  { today: "2026-12-27", slots: [...dygn("2026-12-27", "+01:00"), ...dygn("2026-12-28", "+01:00")] },
  { today: "2026-12-27", slots: dygn("2026-12-27", "+01:00") },
  { today: "2026-07-05", slots: [...dygn("2026-07-05", "+02:00", "minus"), ...dygn("2026-07-06", "+02:00", "minus")] },
  { today: "2026-07-05", slots: [...dygn("2026-07-05", "+02:00", "platt"), ...dygn("2026-07-06", "+02:00")] }
];
const pass = (r) => r && { cost: r.cost, start: +r.start, end: +r.end };
const cases = [];
const bilar = CARS.filter((c, i) => c.popular || c.fas || i % 40 === 0).slice(0, 60);
serier.forEach((d, di) => [0.4, 6.95, 13.27, 18.51, 23.6].forEach((h, hi) => bilar.filter((_, i) => i % 5 === (di + hi) % 5).forEach((c, i) => {
  const box = [2.3, 3.7, 7.4, 11, 22][(i + hi) % 5], fees = [80, 0, 62.5][(i + di) % 3], vinter = [null, "mild", "cold", "harsh"][(i + hi + di) % 4];
  const from = [20, 10, 50][i % 3], to = [80, 100, 90][(i + hi) % 3], w = vinter && win.voltladdLevel(vinter);
  const s = { vat: true, fees, power: F.carPower(box, c, false) }, now = d.slots[0].start + Math.round(h * 3.6e6);
  NOW.t = now;
  const slots = d.slots.map((x) => ({ start: new Date(x.start), end: new Date(x.start + 9e5), spot: x.spot }));
  const energy = c.kwh * (to - from) / 100 / (w ? w.loss : .9);
  const nu = F.simulate(slots, now, energy, s), best = F.cheapestRun(slots, s, now, energy, nu, null, false), span = F.cheapSpan(slots, s, now, best, energy, null);
  cases.push({ serie: di, now, car: c.id, box, fees, vinter: vinter || "none", from, to, power: s.power, energy, nu: pass(nu) || undefined, best: pass(best) || undefined,
    span: span ? { start: +span.start, end: +span.end, latest: +span.latest, extra: span.extra, text: F.spanText(span, now, d.today), extraText: F.extraKr(span) } : undefined,
    tid: F.duration(energy / s.power), kostnad: best ? F.kr(best.cost) : undefined,
    perMil: c.mil * win.voltladdUse(w, c) / (w ? w.loss : .9), rackvidd: F.num(c.kwh / (c.mil * win.voltladdUse(w, c)), 0) });
})));
fs.writeFileSync(I + "Tests/facit.json", JSON.stringify({ serier: serier.map((d) => ({ today: d.today, start: d.slots.map((x) => x.start), spot: d.slots.map((x) => x.spot) })), cases }) + "\n");
console.log(CARS.length + " bilar, " + cases.length + " uträkningar, " + cases.filter((c) => c.span).length + " med billig tid, " + cases.filter((c) => !c.best).length + " som inte hinner klart");
