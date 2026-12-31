#!/usr/bin/env node
// Letar efter trasiga interna länkar i sajtens HTML-filer och sitemap.xml.
// Kollar href, src, srcset och content="https://www.elladda.nu/..." (canonical, og:image m.m.)
// samt att #ankare finns som id på målsidan. Externa länkar kollas inte.
// Körs i CI (.github/workflows/kontroll.yml) och kan köras lokalt: node scripts/kolla-lankar.js
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SITE = /^https?:\/\/(www\.)?elladda\.nu(?=\/|$)/i;
const SKIP = /^(https?:|mailto:|tel:|sms:|data:|javascript:|blob:|\/\/)/i;

const htmlFiles = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html")).sort();
const ids = new Map(); // fil -> Set av id
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const idsOf = (f) => {
  if (!ids.has(f)) {
    const s = new Set();
    for (const m of read(f).matchAll(/\s(?:id|name)="([^"]+)"/g)) s.add(m[1]);
    ids.set(f, s);
  }
  return ids.get(f);
};

// Så som GitHub Pages löser upp en sökväg: /bilar -> bilar.html, /mapp/ -> mapp/index.html.
function resolve(urlPath) {
  let p = decodeURIComponent(urlPath).replace(/^\/+/, "");
  const cands = p === "" || p.endsWith("/") ? [p + "index.html"] : [p, p + ".html", p + "/index.html"];
  for (const c of cands) {
    const full = path.join(ROOT, c);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return c;
  }
  return null;
}

const cars = new Set([...read("cars.js").matchAll(/\bid: "([^"]+)"/g)].map((m) => m[1]));
const errors = [];
function check(file, raw, attr) {
  const url = raw.trim().replace(/&amp;/g, "&");
  if (!url) return;
  let target = url;
  if (SITE.test(target)) target = target.replace(SITE, "") || "/";
  else if (SKIP.test(target)) return;
  const [beforeHash, hash] = target.split("#");
  const p = beforeHash.split("?")[0];
  let resolved;
  if (p === "") resolved = file; // bara #ankare eller ?query: samma sida
  else {
    const abs = p.startsWith("/") ? p : "/" + path.posix.join(path.posix.dirname("/" + file), p);
    resolved = resolve(abs);
    if (!resolved) return errors.push(`${file}: ${attr}="${raw}" pekar på en fil som inte finns`);
  }
  // "Räkna i kalkylatorn" (./#bil=kia-ev9): app.js på startsidan och laddbox.js läser bilen, så den ska finnas i cars.js.
  const car = hash && (resolved === "index.html" || resolved === "laddbox.html") && /^bil=([^&]+)/.exec(hash);
  if (car) {
    if (!cars.has(car[1])) errors.push(`${file}: ${attr}="${raw}" pekar på en bil som inte finns i cars.js`);
    return;
  }
  // Jämförelsen (jamfor-elbilar#bil+bil): alla bilar i länken ska finnas.
  const jamfor = hash && resolved === "jamfor-elbilar.html" && !idsOf(resolved).has(hash) && hash.split("+");
  if (jamfor && jamfor.every((id) => fs.existsSync(path.join(ROOT, `ladda-${id}.html`)))) return;
  if (hash && resolved.endsWith(".html") && !idsOf(resolved).has(decodeURIComponent(hash))) {
    errors.push(`${file}: ${attr}="${raw}" pekar på #${hash}, som saknas i ${resolved}`);
  }
}

let count = 0;
for (const f of htmlFiles) {
  // Hoppa över innehåll i <script> och HTML-kommentarer, där "href=" kan stå i kod.
  const html = read(f).replace(/<!--[\s\S]*?-->/g, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => m.slice(0, m.indexOf(">") + 1));
  for (const m of html.matchAll(/\s(href|src)="([^"]*)"/gi)) { count++; check(f, m[2], m[1]); }
  for (const m of html.matchAll(/\ssrcset="([^"]*)"/gi)) {
    for (const part of m[1].split(",")) { count++; check(f, part.trim().split(/\s+/)[0], "srcset"); }
  }
  for (const m of html.matchAll(/\scontent="(https?:\/\/(?:www\.)?elladda\.nu[^"]*)"/gi)) { count++; check(f, m[1], "content"); }
}
if (fs.existsSync(path.join(ROOT, "sitemap.xml"))) {
  for (const m of read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)) { count++; check("sitemap.xml", m[1], "loc"); }
}

if (errors.length) {
  console.error(`Hittade ${errors.length} trasiga interna länkar (av ${count} kollade):`);
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log(`Alla ${count} interna länkar i ${htmlFiles.length} HTML-filer och sitemap.xml fungerar.`);
