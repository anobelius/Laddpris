#!/usr/bin/env node
/* Elladda – räknar ut vad elen kostade i snitt för varje timme på dygnet under ett år.
 *
 *   node scripts/dygn.js 2026 [mapp]     skriver data/dygn-2026.json
 *
 * Körs en gång om året. Hämtar alla dagar i fyra elområden (1 460 små filer) och sparar dem i mappen,
 * så att en avbruten körning kan fortsätta. Öre/kWh inkl. moms, utan avgifter.
 * Sommarhalvåret är april–september, vinterhalvåret resten.
 * Källa: https://www.elprisetjustnu.se (öppet API). */
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const AR = +process.argv[2], MAPP = process.argv[3] || path.join(os.tmpdir(), "elladda-dygn");
if (!(AR >= 2023)) { console.error("Ange ett år: node scripts/dygn.js 2026"); process.exit(1); }
const AREAS = ["SE1", "SE2", "SE3", "SE4"], FONSTER = 4; // timmar i laddfönstret
fs.mkdirSync(MAPP, { recursive: true });

async function dag(area, iso) {
  const fil = path.join(MAPP, `${area}-${iso}.json`);
  if (fs.existsSync(fil)) return JSON.parse(fs.readFileSync(fil, "utf8"));
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`https://www.elprisetjustnu.se/api/v1/prices/${iso.slice(0, 4)}/${iso.slice(5)}_${area}.json`);
      if (!r.ok) throw new Error(String(r.status));
      const t = await r.text(), d = JSON.parse(t);
      fs.writeFileSync(fil, t);
      return d;
    } catch (e) {
      if (i === 3) throw new Error(`${area} ${iso}: ${e.message}`);
      await new Promise((ja) => setTimeout(ja, 1000 * (i + 1)));
    }
  }
}
const snitt = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const r1 = (v) => Math.round(v * 10) / 10;

(async () => {
  const dagar = [], ut = { ar: AR, enhet: "öre/kWh inkl. moms, utan avgifter", kalla: "elprisetjustnu.se", fonster: FONSTER };
  for (let d = new Date(Date.UTC(AR, 0, 1)); d.getUTCFullYear() === AR; d = new Date(+d + 864e5)) dagar.push(d.toISOString().slice(0, 10));
  for (const area of AREAS) {
    const alla = [];
    for (let i = 0; i < dagar.length; i += 5) {
      alla.push(...await Promise.all(dagar.slice(i, i + 5).map(async (iso) => {
        // Kvartarna läggs i den timme de börjar, i svensk tid. Dagarna då klockan ställs om har 23 eller 25 timmar.
        const h = Array.from({ length: 24 }, () => []);
        for (const q of await dag(area, iso)) h[+q.time_start.slice(11, 13)].push(q.SEK_per_kWh * 125);
        return { iso, h: h.map((x) => (x.length ? snitt(x) : null)) };
      })));
    }
    const perTimme = (l) => Array.from({ length: 24 }, (_, t) => r1(snitt(l.map((d) => d.h[t]).filter((v) => v !== null))));
    const sommar = alla.filter((d) => +d.iso.slice(5, 7) >= 4 && +d.iso.slice(5, 7) <= 9), vinter = alla.filter((d) => !sommar.includes(d));
    const hela = alla.filter((d) => d.h.every((v) => v !== null));
    const start = (d, t) => snitt(d.h.slice(t, t + FONSTER)), starter = Array.from({ length: 25 - FONSTER }, (_, t) => t);
    ut[area] = {
      dagar: alla.length, timmar: perTimme(alla), sommar: perTimme(sommar), vinter: perTimme(vinter),
      // Fyra timmar i sträck: dygnets billigaste, direkt efter jobbet (kl. 17) och alltid vid midnatt.
      bast: r1(snitt(hela.map((d) => Math.min(...starter.map((t) => start(d, t)))))),
      kl17: r1(snitt(hela.map((d) => start(d, 17)))),
      natt: r1(snitt(hela.map((d) => start(d, 0))))
    };
  }
  fs.writeFileSync(path.join(__dirname, "..", "data", `dygn-${AR}.json`), JSON.stringify(ut).replace(/("SE\d":)/g, "\n$1") + "\n");
  console.log("Skrev data/dygn-" + AR + ".json");
})().catch((e) => { console.error("Fel:", e.message); process.exit(1); });
