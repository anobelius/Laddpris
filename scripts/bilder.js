#!/usr/bin/env node
/* Renderar ikoner och delningsbild (og.png). Kräver Playwright.
 * Kör från repots rot:  node scripts/bilder.js */
"use strict";
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const BOLT = '<path d="M18.5 4 8 18h7l-1.5 10L24 14h-7l1.5-10z" fill="#fff"/>';

function icon(size, maskable) {
  // Maskable: hela ytan fylld och blixten inom säker zon.
  const inner = maskable
    ? `<rect width="32" height="32" fill="#0f766e"/><g transform="translate(6.4 6.4) scale(.6)">${BOLT}</g>`
    : `<rect width="32" height="32" fill="#0f766e"/>${BOLT}`;
  return `<html><body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" style="display:block">${inner}</svg></body></html>`;
}

const OG = `<html><head><style>
  body { margin:0; width:1200px; height:630px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(135deg, #0f766e 0%, #0b5952 100%); color:#fff; display:flex; overflow:hidden; }
  .l { padding: 80px 0 80px 84px; display:flex; flex-direction:column; justify-content:center; flex: 1; }
  .brand { display:flex; align-items:center; gap:18px; font-size:44px; font-weight:800; letter-spacing:-.02em; }
  .brand svg { width:64px; height:64px; }
  h1 { font-size: 68px; line-height:1.05; margin: 42px 0 20px; letter-spacing:-.03em; font-weight:800; max-width: 640px; }
  p { font-size: 30px; margin:0; opacity:.85; max-width: 600px; }
  .r { width: 420px; display:flex; align-items:flex-end; gap:12px; padding: 0 70px 110px 0; }
  .b { flex:1; border-radius: 10px 10px 4px 4px; }
</style></head><body>
  <div class="l">
    <div class="brand"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#fff"/><path d="M18.5 4 8 18h7l-1.5 10L24 14h-7l1.5-10z" fill="#0f766e"/></svg>Voltladd</div>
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
  for (const [file, w, h, html] of shots) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.screenshot({ path: path.join(ROOT, file) });
    await page.close();
    console.log("Skrev", file);
  }
  await browser.close();
})();
