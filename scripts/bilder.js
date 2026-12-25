#!/usr/bin/env node
/* Renderar ikoner, favikoner och delningsbild (og.png). Kräver Playwright.
 * Kör från repots rot:  node scripts/bilder.js */
"use strict";
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
// Loggan: bara blixten, centrerad. Utan ruta i sidhuvudet och fliken, på en grön ruta som ikon på hemskärmen.
const bolt = (scale, color) => `<path transform="translate(16 16) scale(${scale}) translate(-16.55 -13.9)" d="M18 4.5 10.2 15.6c-.3.5 0 1.1.6 1.1h4.4l-1.1 6.3c-.1.5.6.8.9.3l7.8-11.1c.3-.5 0-1.1-.6-1.1h-4.4l1.1-6.3c.1-.5-.6-.8-.9-.3z" fill="${color}"/>`;
const svg = (size, inner) => `<html><body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block">${inner}</svg></body></html>`;
// Maskable: blixten mindre, inom säker zon.
const icon = (size, maskable) => svg(size, `<rect width="32" height="32" fill="#0f766e"/>${bolt(maskable ? .75 : 1.1, "#fff")}`);
// En grön som syns på både ljusa och mörka flikar (favicon.svg byter färg själv).
const fav = (size) => svg(size, bolt(1.55, "#0d9488"));

const OG = `<html><head><style>
  body { margin:0; width:1200px; height:630px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(135deg, #0f766e 0%, #0b5952 100%); color:#fff; display:flex; overflow:hidden; }
  .l { padding: 80px 0 80px 84px; display:flex; flex-direction:column; justify-content:center; flex: 1; }
  .brand { display:flex; align-items:center; gap:16px; font-size:44px; font-weight:800; letter-spacing:-.02em; }
  .brand svg { width:42px; height:58px; }
  h1 { font-size: 68px; line-height:1.05; margin: 42px 0 20px; letter-spacing:-.03em; font-weight:800; max-width: 640px; }
  p { font-size: 30px; margin:0; opacity:.85; max-width: 600px; }
  .r { width: 420px; display:flex; align-items:flex-end; gap:12px; padding: 0 70px 110px 0; }
  .b { flex:1; border-radius: 10px 10px 4px 4px; }
</style></head><body>
  <div class="l">
    <div class="brand"><svg viewBox="9 3.4 15.1 21"><path d="M18 4.5 10.2 15.6c-.3.5 0 1.1.6 1.1h4.4l-1.1 6.3c-.1.5.6.8.9.3l7.8-11.1c.3-.5 0-1.1-.6-1.1h-4.4l1.1-6.3c.1-.5-.6-.8-.9-.3z" fill="#fff"/></svg>Elladda.nu</div>
    <h1>När är det billigast att ladda elbilen?</h1>
    <p>Dagens elpriser för SE1–SE4 och vad laddningen kostar.</p>
  </div>
  <div class="r">
    ${[62, 78, 90, 70, 44, 26, 18, 22, 38, 66].map((h, i) =>
      `<div class="b" style="height:${h * 3.6}px;background:${i >= 5 && i <= 7 ? "#5eead4" : h > 60 ? "rgba(255,255,255,.35)" : "rgba(255,255,255,.6)"}"></div>`).join("")}
  </div>
</body></html>`;

(async () => {
  const browser = await chromium.launch();
  const shots = [
    ["og.png", 1200, 630, OG],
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
