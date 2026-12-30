// Skriver ios/Shared/cars.json (bilarna från cars.js) och ios/Tests/facit.json:
// uträkningar gjorda med sajtens egen kod i app.js, som appens Swift-kod ska ge samma svar som.
// Kör: node ios/scripts/bilar.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const R = path.join(__dirname, "..", "..") + "/", I = R + "ios/";
const src = fs.readFileSync(R + "cars.js", "utf8"), win = {};
vm.runInNewContext(src, { window: win });
const CARS = win.VOLTLADD_CARS;
const falt = ["id", "brand", "fran", "till", "kwh", "mil", "ac", "acAlt", "fas", "enfas", "dc", "vp", "popular", "prel", "drift", "sok", "dcVal", "dcNot", "acKan", "bild", "bildAr", "andra"];
// Samma ordning som i sajtens listor inom varje märke: bilar som säljs nu först, den senaste överst.
const rows = [...new Set(CARS.map((c) => c.brand))].flatMap((b) => win.voltladdOrdning(CARS.filter((c) => c.brand === b))).map((c) => {
  const o = { name: win.voltladdName(c, true), extra: win.voltladdExtra(c) };
  falt.forEach((k) => { if (c[k] !== undefined) o[k] = c[k]; });
  if (c.se) o.se = String(c.se);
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
// Nätbolagens effektavgifter, som i sajtens lista.
const ta = (a, b) => app.slice(app.indexOf("\n  var " + a + " ="), app.indexOf("\n  " + b, app.indexOf("\n  var " + a + " =")));
const nat = {};
const listor = ta("FEES_GUESS", "function stdAvgift") + ta("EFFEKT", "function initEffekt");
vm.runInNewContext(listor + "\nout.har = EFFEKT; out.ingen = EFFEKT_INGEN; out.over = OVERFORING; out.andel = OVERFORING_ANDEL; out.kvart = ANDEL_KVART;", { out: nat });
// Nätavgiften i öre/kWh och andelen av elpriset i procent, båda för 2026 och 2027. kvart: andelen följer varje kvarts pris.
const avgift = (id) => ({ nat: nat.over[id], andel: nat.andel[id], kvart: nat.kvart[id] });
const delar = (d) => d.map((x) => ({ vinter: x[0], sommar: x[1], tider: x.slice(2) }));
const natbolag = Object.keys(nat.har).map((id) => {
  const b = nat.har[id];
  return { id, omr: b.omr, namn: b.namn, delar: delar(b.delar), text: b.text, n: b.n || 0, vardag: !!b.vardag, skar: !!b.skar, sammaDygn: !!b.sammaDygn, normaltid: !!b.normaltid, sommarHelaDygnet: !!b.sommarHelaDygnet,
    lank: b.lank, nivaer: b.nivaer, hogTid: b.hogTid, lagenhet: b.lagenhet, alternativ: b.alternativ,
    ...avgift(id), nytt: b.nytt && { delar: delar(b.nytt.delar), text: b.nytt.text } };
}).concat(Object.keys(nat.ingen).map((id) => ({ id, ...avgift(id), namn: nat.ingen[id], delar: [], text: "", n: 0, vardag: false, skar: false, sammaDygn: false, normaltid: false, sommarHelaDygnet: false })));
fs.writeFileSync(I + "Shared/natbolag.json", "[\n" + natbolag.map((b) => JSON.stringify(b)).join(",\n") + "\n]\n");

const names = ["stockholmDate", "stockholmHour", "winterOf", "lossFactor", "useFactor", "sakringKw", "husLast", "husProfil", "snittOkning", "dygnToppar", "toppOkning", "tvaOkning", "lastTimmar", "effektOkning", "felOmrade", "effektPris", "harPris", "ledigDag", "passTimmar", "foljdTimmar", "bilensTimme", "passOkning", "hogTidPris", "passFor", "medEffekt",
  "monthAvgSpot", "contractStats", "contractPrice", "addDays", "hm", "hourOf", "shownEnd", "endAt", "clockAt", "kr", "krHel", "wholeMinutes", "duration", "num",
  "version", "carPower", "faser", "varmeTemp", "varmeEffekt", "dcAverage", "powerOf", "sakradEffekt", "sattEffekt", "kwTopp", "kwFor", "husForHogt", "klockslag", "readyDeadline", "avgiftTider", "startFor", "stdAvgift", "arStdAvgift", "natAvgift", "natRorligt", "dyrasteStart", "effectivePrice", "simulate", "cheapestRun", "cheapSpan", "extraKr", "spanText"];
const NOW = { t: 0 };
const FakeDate = class extends Date { constructor(...a) { a.length ? super(...a) : super(NOW.t); } static now() { return NOW.t; } };
const ctx = { Date: FakeDate, Intl, Math, Number, String, Object, isFinite, out: {}, window: win };
vm.runInNewContext('var TZ = "Europe/Stockholm", SPAN_ORE = 3, LOSS_FACTOR = .9, timInfo = {}, hogInfo = {}, monthFile = null, bilVer = "";\n' +
  listor + "\nfunction findCar(id) { return window.VOLTLADD_CARS.filter(function (c) { return c.id === id; })[0] || null; }\nout.manad = function (f) { monthFile = f; };\nout.version_ = function (v) { bilVer = v; };\n" + names.concat("dayWord").map(fn).join("\n") +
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
const VINTER = [null, "mild", "cold", "harsh", "t-6", "t3", "t0", "t14", "t-17", "t-25", "t-10"];
const cases = [];
const bilar = CARS.filter((c, i) => c.popular || c.fas || i % 40 === 0).slice(0, 60);
serier.forEach((d, di) => [0.4, 6.95, 13.27, 18.51, 23.6].forEach((h, hi) => bilar.filter((_, i) => i % 5 === (di + hi) % 5).forEach((c, i) => {
  const box = [2.3, 3.7, 7.4, 11, 22][(i + hi) % 5], fees = [80, 0, 62.5][(i + di) % 3], vinter = VINTER[(i + hi + di) % 11];
  const from = [20, 10, 50][i % 3], to = [80, 100, 90][(i + hi) % 3], w = vinter && win.voltladdLevel(vinter);
  const s = { vat: true, fees, power: F.carPower(box, c, false) }, now = d.slots[0].start + Math.round(h * 3.6e6) + 47000 * (i % 2); // hälften mitt i en minut, som i verkligheten
  NOW.t = now;
  const slots = d.slots.map((x) => ({ start: new Date(x.start), end: new Date(x.start + 9e5), spot: x.spot }));
  const energy = c.kwh * (to - from) / 100 / (w ? w.loss : .9);
  const nu = F.simulate(slots, now, energy, s), best = F.cheapestRun(slots, s, now, energy, nu, null, false), span = F.cheapSpan(slots, s, now, best, energy, null);
  cases.push({ serie: di, now, car: c.id, box, fees, vinter: vinter || "none", from, to, power: s.power, energy, nu: pass(nu) || undefined, best: pass(best) || undefined,
    span: span ? { start: +span.start, end: +span.end, latest: +span.latest, extra: span.extra, text: F.spanText(span, now, d.today), extraText: F.extraKr(span) } : undefined,
    tid: F.duration(energy / s.power), kostnad: best ? F.kr(best.cost) : undefined,
    perMil: c.mil * win.voltladdUse(w, c) / (w ? w.loss : .9), rackvidd: F.num(c.kwh / (c.mil * win.voltladdUse(w, c)), 0) });
})));
// Effektavgift, elavtal, egen laddeffekt och annan bil. Datumen täcker vinter och sommar, 2026 och 2027, vardag, helg och röda dagar.
const extra = [], VARME = [null, "fjarr", "berg", "pump", "luft", "franluft", "panna"], egna = CARS.filter((c) => c.acAlt).slice(0, 4).concat(CARS.filter((c) => c.fas === 2).slice(0, 4), CARS.filter((c) => c.popular).slice(0, 5), [null]);
const manad = { start: "2026-11-25", SE3: Array.from({ length: 80 }, (_, i) => i % 9 === 4 ? null : 20 + (i * 37) % 60) };
manad.SE2 = manad.SE4 = manad.SE3;
F.manad(manad);
["2026-12-23", "2026-12-28", "2027-01-05", "2027-01-15", "2027-03-25", "2026-07-06", "2027-05-13", "2027-05-06", "2026-12-31", "2027-03-31", "2026-10-31"].forEach((dag, di) => {
  const off = new Date(dag + "T12:00:00Z").toLocaleString("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit" }) === "14" ? "+02:00" : "+01:00", morgon = di % 3 !== 1;
  const rader = [...dygn(dag, off), ...(morgon ? dygn(F.addDays(dag, 1), off, di % 2 ? "minus" : undefined) : [])];
  const serie = serier.push({ today: dag, slots: rader }) - 1;
  const slots = rader.map((x) => ({ start: new Date(x.start), end: new Date(x.start + 9e5), spot: x.spot, key: dag === F.stockholmDate(new Date(x.start)) ? dag : F.addDays(dag, 1) }));
  Object.keys(nat.har).concat("vattenfall", "annat").forEach((bolag, bi) => [7.3, 16.6].forEach((h, hi) => {
    const c = egna[(bi + di + hi) % egna.length], vinter = VINTER[(bi + di + hi) % 11], mil = [125, 20, 310][(bi + hi) % 3], batteri = 47.5, sakring = [null, 16, 20, 25][(bi + di * 3 + hi) % 4];
    const box = c && c.acAlt && hi ? c.acAlt : [11, 6.9, 7.4, 3.7, 4.1][(bi + di) % 5], egen = ![11, 7.4, 3.7].includes(box) || !!(c && c.acAlt && hi);
    const from = [20, 40][hi], to = [80, 100][(bi + di) % 2], avtal = ["hour", "fixed", "month"][(bi + di) % 3], forluster = (bi + di + hi) % 5 !== 0;
    // Hälften följer nätbolagets avgift och hälften har ett eget belopp.
    const eget = extra.length % 2 ? 80 : null, omr = (nat.har[bolag] || {}).omr || "SE3", fees = eget != null ? eget : (F.natAvgift(bolag, omr, dag) || { summa: F.stdAvgift(omr) }).summa;
    const s = { vat: true, area: "SE3", fees, losses: forluster, winter: !!vinter, winterLevel: vinter, car: c ? c.id : "custom", kwhPerMil: c ? c.mil : 1.8, milPerMonth: mil, power: F.carPower(box, c, egen),
      contract: avtal, contractFixed: 91.5, effekt: true, effektBolag: bolag, effektEgen: 41.25, effektSakring: sakring, feesEgen: eget != null };
    // Uppvärmning, husets egen topp, klartid och bilens andra laddare med en lägre effekt.
    const nr = extra.length, varme = VARME[nr % 7], varmeKw = varme && varme !== "fjarr" && nr % 4 === 1 ? 2.5 : null, hus = nr % 5 === 2 ? 8 : nr % 11 === 3 ? 2 : null;
    const klar = nr % 3 === 1 ? ["07:00", "05:20", "23:15", "12:00"][nr % 4] : null, ver = !!(c && c.acAlt && egen && nr % 2);
    F.version_(ver ? c.id : "");
    Object.assign(s, { varme, varmeKw, effektHus: hus });
    F.sattEffekt(s, c, box, egen, false);
    const now = rader[0].start + Math.round(h * 3.6e6), energy = (c ? c.kwh : batteri) * (to - from) / 100 / F.lossFactor(s);
    NOW.t = now;
    s.area = omr; // nätbolagets eget elområde
    const p = F.medEffekt(s, dag, energy), kvar = slots.filter((x) => +x.end > now), fran = (t) => p ? F.effektOkning(p, [{ power: s.power, hours: energy / s.power, kw: F.kwFor(s) }], t, s.pass) : 0,
      frist = klar ? F.readyDeadline(now, klar, (t) => F.startFor(t, energy, s)) : null, sen = !!(frist && frist.tooLate), till = frist && !sen ? frist.at : null;
    const nu = F.simulate(kvar, now, energy, s), best = F.cheapestRun(kvar, s, now, energy, nu, till, sen), span = sen ? null : F.cheapSpan(kvar, s, now, best, energy, till);
    const j = Object.assign({}, s, { jamnt: true }), lika = avtal === "hour" ? null : F.cheapestRun(kvar, j, now, energy, F.simulate(kvar, now, energy, j), till, sen);
    extra.push({ omr: s.area, forluster, mil, serie, now, bil: s.car, batteri, box, egen, fees, eget, vinter: vinter || "none", from, to, avtal, fast: 91.5, bolag, egenAvgift: 41.25, sakring, power: s.power, energy,
      best: pass(best) || undefined, avgift: best ? best.avgift : 0, avgiftNu: nu ? nu.avgift : 0, varme, varmeKw, hus, klar, sen, ver, frist: frist ? +frist.at : undefined, lika: pass(lika) || undefined, tider: p && kvar.length ? F.avgiftTider(kvar, p).map((x) => ({ start: +x.start, end: +x.end, level: x.level })) : [], forHogt: !!F.husForHogt(s), fran17: fran(17), fran22: fran(22),
      dyrast: pass(F.dyrasteStart(kvar, s, now, energy)) || undefined, span: span ? { start: +span.start, end: +span.end } : undefined, avtalspris: avtal === "hour" ? undefined : F.contractPrice(s, { today: dag, slots }) });
  }));
});
// Nätavgiften i alla elområden, 2026 och 2027.
const natavgifter = Object.keys(nat.har).concat(Object.keys(nat.ingen)).flatMap((bolag) => ["SE1", "SE2", "SE3", "SE4"].flatMap((omr) => ["2026-07-06", "2026-11-10", "2026-12-28", "2027-01-05"].map((dag) => {
  const a = F.natAvgift(bolag, omr, dag);
  return { bolag, omr, dag, nat: a.nat, skatt: a.skatt, summa: a.summa };
})));
// Kostnaden per månad: snittet av de billigaste kvartarna varje dygn.
const dagar = serier.map((d) => d.slots.slice(0, 96)), smart = [[2, 2.3], [7, 11], [31.5, 3.7], [60, 2.3]].map(([kwh, power]) =>
  ({ kwh, power, pris: F.contractStats(dagar.map((d) => d.map((x) => ({ start: x.start, end: x.start + 9e5, spot: x.spot }))), kwh, power).smart }));
// Elområdet på orter i hela landet, vid gränserna och utanför Sverige.
const ringar = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/elomraden.json"), "utf8")), kx = {};
vm.runInNewContext(fn("areaAt") + "\nout.areaAt = areaAt;", { out: kx, Math });
const platser = [];
for (let lat = 54.5; lat < 70; lat += .7) for (let lon = 10.3; lon < 25; lon += 1.3) {
  const n = kx.areaAt(lon, lat, ringar);
  platser.push({ lat, lon, omr: n[0].area, km: n[0].km, nara: n[1].km });
}
fs.writeFileSync(I + "Tests/facit.json", JSON.stringify({ platser, natavgifter, smart, manad, extra, serier: serier.map((d) => ({ today: d.today, start: d.slots.map((x) => x.start), spot: d.slots.map((x) => x.spot) })), cases }) + "\n");
console.log(CARS.length + " bilar, " + cases.length + " uträkningar, " + extra.length + " med avtal och effektavgift, " + cases.filter((c) => c.span).length + " med billig tid, " + cases.filter((c) => !c.best).length + " som inte hinner klart");
