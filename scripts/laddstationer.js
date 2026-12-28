#!/usr/bin/env node
/* Elladda – hämtar alla laddstationer för elbil i Sverige till data/laddstationer.json.
 *
 * Källa: OpenStreetMap via Overpass API (data under ODbL, © OpenStreetMap-bidragsgivare).
 * Körs en gång i veckan av .github/workflows/laddstationer.yml (nytt försök natten efter om det misslyckas) och kan köras för hand:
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

  // Kända felstavningar i källan rättas här, så att operatören går att hitta i sin app.
  const operator = (t.operator || t.network || t.brand || "").trim().replace(/^Allgo$/i, "Allego");
  // Utan namn och operatör: adressen eller orten säger mer än bara "Laddstation".
  const street = t["addr:street"] ? (t["addr:street"] + (t["addr:housenumber"] ? " " + t["addr:housenumber"] : "")) : "";
  const place = street || t["addr:place"] || t["addr:city"] || "";
  const name = (t.name || t["name:sv"] || operator || (place ? "Laddstation, " + place : "Laddstation")).trim();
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
// Prova alla servrar; misslyckas alla, vänta och försök igen. Avbrotten kan vara längre än några
// minuter, så väntan ökar (5, 15 och 30 min). Misslyckas allt försöker arbetsflödet igen natten efter.
const ROUNDS = 4, WAIT_MIN = [5, 15, 30];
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

// Samma laddstation finns ibland flera gånger i OpenStreetMap (t.ex. en punkt per laddstolpe).
// Stationer inom 40 m med samma operatör (eller samma namn) slås ihop till en.
const SAME_M = 40;
function dedupe(stations) {
  const key = (s) => (s[3] || s[2]).toLowerCase();
  const cell = (lat, lon) => Math.floor(lat / 0.0004) + ":" + Math.floor(lon / 0.0008);
  const grid = new Map(), kept = [];
  const metres = (a, b) => {
    const dy = (a[0] - b[0]) * 111320, dx = (a[1] - b[1]) * 111320 * Math.cos(a[0] * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  };
  const generic = (n) => /^laddstation\b/i.test(n);
  for (const s of stations) {
    const k = key(s), [cy, cx] = cell(s[0], s[1]).split(":").map(Number);
    let twin = null;
    for (let dy = -1; dy <= 1 && !twin; dy++) for (let dx = -1; dx <= 1 && !twin; dx++) {
      for (const o of grid.get((cy + dy) + ":" + (cx + dx)) || []) {
        if (key(o) === k && metres(o, s) < SAME_M) { twin = o; break; }
      }
    }
    if (!twin) {
      kept.push(s);
      const c = cell(s[0], s[1]);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push(s);
      continue;
    }
    // Behåll de bästa uppgifterna från båda.
    if (generic(twin[2]) && !generic(s[2])) twin[2] = s[2];
    if (!twin[3] && s[3]) twin[3] = s[3];
    if (s[4].length > twin[4].length) twin[4] = s[4];
    twin[5] = Math.max(twin[5], s[5]);
    twin[6] = twin[6] || s[6];
    if (s[7].length > twin[7].length) twin[7] = s[7];
  }
  return kept;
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
  const merged = dedupe(stations);
  console.log("Slog ihop", stations.length - merged.length, "dubbletter.");
  stations.length = 0; stations.push(...merged);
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
