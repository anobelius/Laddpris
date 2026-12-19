#!/usr/bin/env node
/* Voltladd – hämtar elprishistorik till data/elpris.json.
 *
 * Sparar dygnets snittpris (öre/kWh exkl. moms, tidsviktat) per elområde och dag
 * från 2022-01-01 till och med i morgon om morgondagens priser är publicerade.
 * Bara saknade dagar och de senaste dygnen hämtas, så skriptet kan köras ofta.
 * Körs dagligen av .github/workflows/elpris.yml och kan också köras för hand:
 *   node scripts/historik.js
 * Källa: https://www.elprisetjustnu.se (öppet API). */
"use strict";
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "data", "elpris.json");
const START = "2022-01-01";
const AREAS = ["SE1", "SE2", "SE3", "SE4"];
const API = "https://www.elprisetjustnu.se/api/v1/prices/";
const REFRESH_DAYS = 3; // hämta alltid om de senaste dygnen

const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const dayIndex = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(START + "T00:00:00Z")) / 864e5);
const stockholmToday = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchDay(area, iso) {
  const url = `${API}${iso.slice(0, 4)}/${iso.slice(5)}_${area}.json`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Voltladd/1.0 (https://www.voltladd.se)" } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("HTTP " + res.status);
      const rows = await res.json();
      let sum = 0, w = 0;
      for (const r of rows) {
        const h = (Date.parse(r.time_end) - Date.parse(r.time_start)) / 3.6e6;
        sum += Number(r.SEK_per_kWh) * 100 * h;
        w += h;
      }
      return w ? Math.round((sum / w) * 100) / 100 : null;
    } catch (e) {
      if (attempt === 4) throw new Error(`${url}: ${e.message}`);
      await sleep(1000 * attempt);
    }
  }
}

(async () => {
  let data = { start: START, unit: "öre/kWh exkl. moms, dygnets snittpris", source: "elprisetjustnu.se" };
  if (fs.existsSync(FILE)) data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const last = addDays(stockholmToday(), 1);
  const n = dayIndex(last) + 1;

  const jobs = [];
  for (const area of AREAS) {
    const arr = data[area] = data[area] || [];
    while (arr.length < n) arr.push(null);
    arr.length = n;
    for (let i = 0; i < n; i++) {
      if (arr[i] == null || i >= n - 1 - REFRESH_DAYS) jobs.push([area, i]);
    }
  }

  let done = 0, failed = 0;
  const workers = Array.from({ length: 6 }, async () => {
    while (jobs.length) {
      const [area, i] = jobs.shift();
      const iso = addDays(START, i);
      try {
        const v = await fetchDay(area, iso);
        if (v != null || data[area][i] == null) data[area][i] = v;
      } catch (e) {
        failed++;
        console.error(e.message);
      }
      if (++done % 500 === 0) console.log(`${done} dagar hämtade…`);
    }
  });
  await Promise.all(workers);

  // Ta bort dagar i slutet som saknas (t.ex. i morgon före kl. 13).
  for (const area of AREAS) {
    const arr = data[area];
    while (arr.length && arr[arr.length - 1] == null) arr.pop();
  }
  data.end = addDays(START, Math.max(...AREAS.map((a) => data[a].length)) - 1);
  data.updated = new Date().toISOString();

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const body = "{\n" + Object.entries(data).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n") + "\n}\n";
  fs.writeFileSync(FILE, body);
  console.log(`Klart: ${done} hämtningar, ${failed} misslyckade, data till och med ${data.end}.`);
  if (failed > 20) process.exit(1);
})();
