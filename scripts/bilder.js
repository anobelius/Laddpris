#!/usr/bin/env node
/* Renderar ikoner, favikoner och delningsbild (og.png). Kräver Playwright.
 * Kör från repots rot:  node scripts/bilder.js */
"use strict";
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const LOGGA = require("./logga.js");
// Loggan centrerad. Utan ruta i fliken, på en grön ruta som ikon på hemskärmen.
const mark = (scale, color) => `<g style="color:${color}" transform="translate(16 16) scale(${scale}) translate(-16 -16)">${LOGGA}</g>`;
const svg = (size, inner) => `<html><body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block">${inner}</svg></body></html>`;
// Maskable: loggan mindre, inom säker zon.
const icon = (size, maskable) => svg(size, `<rect width="32" height="32" fill="#0f766e"/>${mark(maskable ? .56 : .68, "#fff")}`);
// En grön som syns på både ljusa och mörka flikar (favicon.svg byter färg själv).
const fav = (size) => svg(size, mark(1.08, "#0d9488"));

const OG = `<html><head><style>
  body { margin:0; width:1200px; height:630px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(135deg, #0f766e 0%, #0b5952 100%); color:#fff; display:flex; overflow:hidden; }
  .l { padding: 80px 0 80px 84px; display:flex; flex-direction:column; justify-content:center; flex: 1; }
  .brand { display:flex; align-items:center; gap:16px; font-size:44px; font-weight:800; letter-spacing:-.02em; }
  .brand svg { width:62px; height:62px; }
  .brand span { opacity:.65; }
  h1 { font-size: 68px; line-height:1.05; margin: 42px 0 20px; letter-spacing:-.03em; font-weight:800; max-width: 640px; }
  p { font-size: 30px; margin:0; opacity:.85; max-width: 600px; }
  .r { width: 420px; display:flex; align-items:flex-end; gap:12px; padding: 0 70px 110px 0; }
  .b { flex:1; border-radius: 10px 10px 4px 4px; }
</style></head><body>
  <div class="l">
    <div class="brand"><svg viewBox="0 0 32 32">${LOGGA}</svg><div>Elladda<span>.nu</span></div></div>
    <h1>När är det billigast att ladda elbilen?</h1>
    <p>Dagens elpriser för SE1–SE4 och vad laddningen kostar.</p>
  </div>
  <div class="r">
    ${[62, 78, 90, 70, 44, 26, 18, 22, 38, 66].map((h, i) =>
      `<div class="b" style="height:${h * 3.6}px;background:${i >= 5 && i <= 7 ? "#5eead4" : h > 60 ? "rgba(255,255,255,.35)" : "rgba(255,255,255,.6)"}"></div>`).join("")}
  </div>
</body></html>`;

// Delningsbilden för Elbilsåret 2026. Siffrorna: 40 kWh i SE3, dygnets snittpris + 80 öre, samma som på sidan.
const ARET = `<html><head><style>@font-face{font-family:"Schibsted Grotesk";font-weight:500 800;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(ROOT, "typsnitt/schibsted-grotesk.woff2")).toString("base64")})}</style></head><body style="margin:0;width:1200px;height:630px;background:#0a3b36;color:#fff;font-family:'Schibsted Grotesk',system-ui,sans-serif">
  <div style="padding:64px 84px"><div style="font-size:42px;font-weight:700;color:#7fe8d3">Elbilsåret 2026</div>
  <div style="margin-top:14px;font-size:66px;font-weight:700;letter-spacing:-.03em">Samma laddning, samma månad</div>
  <div style="display:flex;gap:110px;margin-top:44px">
    <div><div style="font-size:158px;font-weight:700;line-height:1;letter-spacing:-.04em;color:#7fe8d3">32 kr</div><div style="font-size:36px;margin-top:10px">27 december</div></div>
    <div><div style="font-size:158px;font-weight:700;line-height:1;letter-spacing:-.04em;color:#ffb4a2">201 kr</div><div style="font-size:36px;margin-top:10px">4 december</div></div></div>
  <div style="margin-top:42px;font-size:32px;color:#a9cdc6">40 kWh i Stockholm. Hur blev det för din bil? Elladda.nu</div></div></body></html>`;

// favicon.svg byter färg efter ljust och mörkt läge.
fs.writeFileSync(path.join(ROOT, "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><style>svg{color:#0f766e}@media (prefers-color-scheme:dark){svg{color:#2dd4bf}}</style><g transform="translate(16 16) scale(1.08) translate(-16 -16)">${LOGGA.replace(/ class="[^"]*"/g, "")}</g></svg>\n`);

(async () => {
  const browser = await chromium.launch();
  const shots = [
    ["og.png", 1200, 630, OG],
    ["og-elbilsaret-2026.png", 1200, 630, ARET],
    ["apple-touch-icon.png", 180, 180, icon(180)],
    ["icon-192.png", 192, 192, icon(192)],
    ["icon-512.png", 512, 512, icon(512)],
    ["icon-512-maskable.png", 512, 512, icon(512, true)]
  ];
  const icoSizes = [16, 32, 48], ico = [];
  shots.push(["favicon-96.png", 96, 96, fav(96), true], ...icoSizes.map((n) => [null, n, n, fav(n), true]));
  for (const [file, w, h, html, clear] of shots) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.setContent(html);
    const png = await page.screenshot({ omitBackground: !!clear });
    await page.close();
    if (!file) { ico.push(png); continue; }
    fs.writeFileSync(path.join(ROOT, file), png);
    console.log("Skrev", file);
  }
  // favicon.ico: en liten innehållsförteckning följd av PNG-bilderna.
  const head = Buffer.alloc(6 + 16 * ico.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(ico.length, 4);
  let at = head.length;
  ico.forEach((png, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = icoSizes[i];
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(at, o + 12);
    at += png.length;
  });
  fs.writeFileSync(path.join(ROOT, "favicon.ico"), Buffer.concat([head, ...ico]));
  console.log("Skrev favicon.ico");
  await browser.close();
})();
