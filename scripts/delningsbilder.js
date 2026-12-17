#!/usr/bin/env node
/* Renderar en delningsbild (1200×630) per bil till og/<id>.jpg. Kräver Playwright.
 * Kör från repots rot:  node scripts/delningsbilder.js [id ...] */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const box = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "cars.js"), "utf8"), box);
const CARS = box.window.VOLTLADD_CARS;
const IMG = JSON.parse(fs.readFileSync(path.join(__dirname, "bilder.json"), "utf8"));
const only = new Set(process.argv.slice(2));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function html(c, img, credit) {
  const name = `${c.brand} ${c.model}`;
  const long = name.length > 26;
  return `<html><head><style>
  * { box-sizing: border-box; }
  body { margin:0; width:1200px; height:630px; overflow:hidden; position:relative;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:#13201d;
    background:
      radial-gradient(ellipse 60% 70% at 72% 45%, #ffffff 0%, rgba(255,255,255,0) 70%),
      linear-gradient(180deg, #e6f4f2 0%, #ffffff 55%, #dcebe8 100%); }
  .bar { position:absolute; left:0; top:0; bottom:0; width:14px; background:#0f766e; }
  .l { position:absolute; left:72px; top:64px; width:480px; }
  .brand { display:flex; align-items:center; gap:14px; font-size:36px; font-weight:800; letter-spacing:-.02em; }
  .brand svg { width:52px; height:52px; }
  .q { margin:54px 0 0; font-size:34px; font-weight:600; color:#4b5d58; letter-spacing:-.01em; }
  h1 { margin:8px 0 0; font-size:${name.length > 34 ? 46 : long ? 54 : 66}px; line-height:1.04; letter-spacing:-.03em; font-weight:800; }
  .pill { display:inline-block; margin-top:34px; padding:12px 22px; border-radius:999px; background:#0f766e; color:#fff;
    font-size:28px; font-weight:700; letter-spacing:-.01em; }
  .kwh { margin-top:18px; font-size:26px; color:#4b5d58; }
  .car { position:absolute; right:26px; bottom:52px; width:640px; filter: drop-shadow(0 8px 10px rgba(16,32,28,.18)); }
  .cr { position:absolute; right:22px; bottom:14px; font-size:15px; color:#6b7c77; }
</style></head><body>
  <div class="bar"></div>
  <div class="l">
    <div class="brand"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#0f766e"/><path d="M18.5 4 8 18h7l-1.5 10L24 14h-7l1.5-10z" fill="#fff"/></svg>Voltladd</div>
    <p class="q">Vad kostar det att ladda en</p>
    <h1>${esc(name).replace("ID. ", "ID.\u00a0").replace(/-/g, "\u2011")}?</h1>
    <div class="pill">Se dagens laddkostnad →</div>
    <div class="kwh">${c.kwh} kWh batteri · elpris SE1–SE4</div>
  </div>
  <img class="car" src="${img}">
  <div class="cr">${esc(credit)}</div>
</body></html>`;
}

(async () => {
  fs.mkdirSync(path.join(ROOT, "og"), { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  let n = 0;
  for (const c of CARS) {
    if (only.size && !only.has(c.id)) continue;
    const file = path.join(ROOT, "bilar", c.id + ".webp");
    if (!fs.existsSync(file) || !IMG[c.id]) continue;
    const img = "data:image/webp;base64," + fs.readFileSync(file).toString("base64");
    const i = IMG[c.id];
    const credit = `Foto (bearbetat): ${i.artist || "okänd"}, ${i.license}, Wikimedia Commons`;
    await page.setContent(html(c, img, credit));
    await page.waitForLoadState("load");
    await page.screenshot({ path: path.join(ROOT, "og", c.id + ".jpg"), type: "jpeg", quality: 82 });
    n++;
  }
  await browser.close();
  console.log("Skrev", n, "delningsbilder i og/");
})();
