#!/usr/bin/env node
/* Elladda – hämtar alla laddstationer för elbil i Sverige till data/laddstationer.json.
 *
 * Källa: OpenStreetMap via Overpass API (data under ODbL, © OpenStreetMap-bidragsgivare).
 * Körs varje vecka av .github/workflows/laddstationer.yml och kan köras för hand:
 *   node scripts/laddstationer.js
 * Kartsidan (laddstationer.html) läser bara den sparade filen, så besökarens
 * position aldrig behöver skickas någonstans. */
"use strict";
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "data", "laddstationer.json");
const SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];
const QUERY = `[out:json][timeout:300];
area["ISO3166-1"="SE"][admin_level=2]->.se;
nwr["amenity"="charging_station"](area.se);
out center tags;`;
const MIN_COUNT = 1000; // färre än så tyder på ett trasigt svar: behåll den gamla filen

const SOCKETS = [
  ["type2_combo", "CCS", true],
  ["chademo", "CHAdeMO", true],
  ["tesla_supercharger_ccs", "Tesla (CCS)", true],
  ["tesla_supercharger", "Tesla", true],
  ["type2", "Typ 2", false],
  ["type2_cable", "Typ 2 med kabel", false],
  ["schuko", "Vanligt eluttag", false]
];

function parseKw(v) {
  if (!v) return 0;
  let max = 0;
  for (const part of String(v).split(/[;,]/)) {
    const m = /([\d.]+)\s*(k?w)?/i.exec(part.trim());
    if (!m) continue;
    let n = parseFloat(m[1]);
    if (m[2] && m[2].toLowerCase() === "w") n /= 1000;
    else if (!m[2] && n > 1000) n /= 1000;
    if (n > max) max = n;
  }
  return Math.round(max * 10) / 10;
}

const kwText = (kw) => String(kw).replace(".", ",") + " kW";

// En station: [lat, lon, namn, operatör, uttag, max kW, snabbladdare 1/0, övrigt]
function describe(el) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (lat == null || lon == null) return null;
  if (t.motorcar === "no" || t.access === "private" || t.access === "no") return null;
  if (t.disused === "yes" || t["disused:amenity"] || t.construction) return null;

  const sockets = [];
  let maxKw = parseKw(t["charging_station:output"]) || parseKw(t.maxpower);
  let dc = false;
  let socketKw = false;
  for (const [key, label, isDc] of SOCKETS) {
    const v = t["socket:" + key];
    if (!v || v === "no" || v === "0") continue;
    const n = parseInt(v, 10);
    const kw = parseKw(t["socket:" + key + ":output"]);
    if (kw > maxKw) maxKw = kw;
    if (kw) socketKw = true;
    if (isDc) dc = true;
    sockets.push((n > 0 ? n + " × " : "") + label + (kw ? " (" + kwText(kw) + ")" : ""));
  }
  // Bara cykel- eller elsparkcykelladdning.
  if (!sockets.length && t.motorcar !== "yes" &&
      (t.bicycle === "yes" || t.bicycle === "designated" || t.scooter === "yes")) return null;
  if (maxKw >= 50) dc = true;
  if (maxKw && !socketKw) sockets.push("upp till " + kwText(maxKw));

  const operator = (t.operator || t.network || t.brand || "").trim();
  const name = (t.name || t["name:sv"] || operator || "Laddstation").trim();
  const extra = [];
  if (/^\d+$/.test(t.capacity || "")) extra.push(t.capacity + (t.capacity === "1" ? " laddplats" : " laddplatser"));
  if (t.opening_hours === "24/7") extra.push("Öppet dygnet runt");
  if (t.fee === "no") extra.push("Gratis");
  if (t.access === "customers") extra.push("För kunder");

  return [
    Math.round(lat * 1e5) / 1e5,
    Math.round(lon * 1e5) / 1e5,
    name,
    operator && operator !== name ? operator : "",
    sockets.join(", "),
    maxKw,
    dc ? 1 : 0,
    extra.join(" · ")
  ];
}

// Overpass-servrarna är ibland tillfälligt överbelastade (502, eller en XML-felsida i stället för JSON).
// Prova alla servrar; misslyckas alla, vänta och försök igen (högst tre omgångar).
const ROUNDS = 3, WAIT_MIN = [2, 5];
async function fetchAll() {
  let lastErr;
  for (let round = 0; round < ROUNDS; round++) {
    if (round) {
      console.warn(`Alla servrar misslyckades – försöker igen om ${WAIT_MIN[round - 1]} min.`);
      await new Promise((r) => setTimeout(r, WAIT_MIN[round - 1] * 60000));
    }
    try { return await fetchOnce(); } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

async function fetchOnce() {
  let lastErr;
  for (const url of SERVERS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Elladda (https://www.elladda.nu)" },
        body: "data=" + encodeURIComponent(QUERY),
        signal: AbortSignal.timeout(330000)
      });
      if (!res.ok) throw new Error(url + ": HTTP " + res.status);
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) {
        // Felsidan säger oftast varför (t.ex. "rate_limited" eller "timeout").
        const why = (text.match(/<p><strong[^>]*>Error<\/strong>:([^<]*)/) || text.match(/<remark>([^<]*)/) || [])[1];
        throw new Error(url + ": svaret var inte JSON" + (why ? " (" + why.trim().slice(0, 160) + ")" : ""));
      }
      if (!Array.isArray(data.elements)) throw new Error(url + ": oväntat svar");
      console.log("Hämtade", data.elements.length, "element från", url);
      return data.elements;
    } catch (err) {
      console.warn("Misslyckades:", err.message);
      lastErr = err;
    }
  }
  throw lastErr;
}

(async () => {
  const elements = await fetchAll();
  const seen = new Set();
  const stations = [];
  for (const el of elements) {
    const id = el.type + "/" + el.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const s = describe(el);
    if (s) stations.push(s);
  }
  stations.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (stations.length < MIN_COUNT) {
    console.error("Bara", stations.length, "laddstationer – behåller den gamla filen.");
    process.exit(1);
  }
  const out = {
    updated: new Date().toISOString().slice(0, 10),
    source: "© OpenStreetMap-bidragsgivare (ODbL)",
    fields: ["lat", "lon", "name", "operator", "sockets", "maxKw", "fast", "extra"],
    stations
  };
  const json = JSON.stringify(out).replace(/\],\[/g, "],\n[");
  const old = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : null;
  if (old && JSON.stringify(old.stations) === JSON.stringify(stations)) {
    console.log("Inga ändringar (" + stations.length + " laddstationer).");
    return;
  }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, json + "\n");
  console.log("Skrev", stations.length, "laddstationer till", path.relative(process.cwd(), FILE));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
