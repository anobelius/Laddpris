#!/usr/bin/env node
/* Genererar sajtens HTML-sidor och sitemap.xml från gemensamma delar.
 * Kör från repots rot:  node scripts/bygg.js
 * Inga beroenden – resultatet är vanliga statiska filer. */
"use strict";

const fs = require("fs");
const path = require("path");

const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const SITE = "https://www.elladda.nu";
const NAME = "Elladda.nu";
const UPDATED = new Date().toISOString().slice(0, 10);
// Senast uppdaterad på guiderna: ändra datumet när innehållet (regler, priser, fakta) ses över.
const GUIDE_DATES = {
  "guide.html": "2026-12-23",
  "laddbox.html": "2026-12-20",
  "effektavgift.html": "2026-12-28",
  "elavtal-elbil.html": "2026-12-20",
  "ladda-bostadsratt.html": "2026-12-26",
  "snabbladdning.html": "2026-12-23",
  "elbil-eller-bensinbil.html": "2026-12-23",
  "elbil-vinter.html": "2026-12-21",
  "laddstationer.html": "2026-12-19",
  "vad-kostar-det-att-ladda-elbil.html": "2026-12-31",
  "nar-ar-elen-billigast.html": "2026-12-31"
};
const MONTHS = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const updatedLine = (file) => {
  const d = GUIDE_DATES[file]; const [y, m, day] = d.split("-").map(Number);
  return `\n    <p class="updated">Senast uppdaterad <time datetime="${d}">${day} ${MONTHS[m - 1]} ${y}</time></p>`;
};

const AREAS = {
  SE1: {
    city: "Luleå",
    city2: "Kiruna",
    cities: "Luleå, Kiruna och Gällivare",
    text: "Elområde 1 är Sveriges nordligaste elområde. Här finns mycket vattenkraft och förhållandevis liten förbrukning, så elpriset är ofta bland de lägsta i landet. Skillnaden mellan dyra och billiga timmar kan ändå bli stor, särskilt under kalla vinterdagar."
  },
  SE2: {
    city: "Sundsvall",
    city2: "Umeå",
    cities: "Sundsvall, Umeå och Östersund",
    text: "Elområde 2 omfattar stora delar av Norrland och har gott om vattenkraft och vindkraft. Priserna ligger ofta nära dem i SE1, men när det blåser mycket eller lite kan priset svänga kraftigt mellan timmarna."
  },
  SE3: {
    city: "Stockholm",
    city2: "Göteborg",
    cities: "Stockholm, Göteborg, Uppsala, Västerås och Örebro",
    text: "Elområde 3 är det största elområdet sett till antal invånare och elförbrukning. Priset påverkas både av vattenkraften i norr och av elpriserna i grannländerna, och skillnaden mellan dag och natt kan vara stor. Därför lönar det sig ofta att välja rätt laddtimmar."
  },
  SE4: {
    city: "Malmö",
    city2: "Helsingborg",
    cities: "Malmö, Helsingborg, Lund och Kristianstad",
    text: "Elområde 4 i södra Sverige har ofta de högsta elpriserna, eftersom området har mindre egen elproduktion och är tätt sammankopplat med elmarknaden i Danmark och Tyskland. Här kan det göra stor skillnad att ladda under dygnets billigaste timmar."
  }
};

// Bildata delas med kalkylatorn (cars.js).
const carSandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "cars.js"), "utf8"), carSandbox);
// Versionsnummer på css/js så att besökare får nya filer direkt efter en ändring.
const ver = (f) => f + "?v=" + require("crypto").createHash("md5").update(fs.readFileSync(path.join(ROOT, f))).digest("hex").slice(0, 8);
const CARS = carSandbox.window.VOLTLADD_CARS;
const WINTER = carSandbox.window.VOLTLADD_WINTER;
const POPULAR = CARS.filter((c) => c.popular);
const carName = carSandbox.window.voltladdName; // carName(c, true) är utan årtal, för rubriker
const carFile = (c) => `ladda-${c.id}.html`;
const TOP_BRANDS = ["Volvo", "Volkswagen", "Kia", "Polestar", "Tesla", "BMW"];
const OTHER_BRANDS = [...new Set(CARS.map((c) => c.brand))].filter((b) => !TOP_BRANDS.includes(b)).sort((a, b) => a.localeCompare(b, "sv"));
// Bilar som säljs nu först, den senaste överst.
const iOrdning = carSandbox.window.voltladdOrdning;
// Bilsidorna: grannarna man sveper till (bilSvep i app.js). Alla bilar är med, i samma ordning som på Alla elbilar.
const SWIPE_ORDER = [...TOP_BRANDS, ...OTHER_BRANDS].flatMap((b) => iOrdning(CARS.filter((c) => c.brand === b && c.bild)));
const swipeNav = (c) => {
  const n = SWIPE_ORDER.length, at = SWIPE_ORDER.indexOf(c);
  const link = (step, cls, label, d) => {
    const o = SWIPE_ORDER[(at + step + n) % n];
    return `<a class="swipe-nav ${cls}" href="${carFile(o)}" data-bild="${o.bild}" aria-label="${label}: ${esc(`${carName(o)}`)}" draggable="false"><svg viewBox="0 0 12 22" width="12" height="22" aria-hidden="true" focusable="false"><path d="${d}"/></svg></a>`;
  };
  return link(-1, "prev", "Föregående bil", "M10 2 2 11l8 9") + "\n        " + link(1, "next", "Nästa bil", "M2 2l8 9-8 9");
};

// Svensk talformattering
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Antaget totalpris (spot + nätavgift + skatt + moms) i exemplen. Ses över varje år.
const EXPRIS = 2;
const EXPRIS_TXT = "2 kr";

// Märkets namn i adresser (bilar#marke-volvo). Sajten visar inga märkesloggor, bara namnen.
// Märken med minst fem versioner får en egen sida med alla versioner bredvid varandra. Färre ger en för tunn sida.
const harMarkessida = (brand) => CARS.filter((c) => c.brand === brand).length >= 5;
const markesFil = (brand) => `elbilar-${brandSlug(brand)}.html`;
const brandSlug = (brand) => brand.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
// Bilbilderna är AI-genererade och ser äkta ut. De ska märkas där de visas (EU:s AI-förordning, artikel 50): AI_NOTE.
const AI_NOTE = `<small class="ai-note">AI-genererad illustration</small>`;
// bildAr i cars.js: vad bilden visar, när bilen har sålts med flera utseenden.
const aiNote = (c) => c.andra ? AI_NOTE.replace("AI-genererad illustration", `AI-genererade illustrationer. Den stora visar ${esc(c.bildAr)}.`) : c.bildAr ? AI_NOTE.replace("illustration", `illustration. Visar ${esc(c.bildAr)}.`) : AI_NOTE;
// Alt-texten säger vad bilden visar, inte bara vilken bil sidan handlar om.
const carAlt = (c) => esc(`${carName(c)}`) + (c.bildAr ? ` (bilden visar ${esc(c.bildAr)})` : "");
// Åren bilen gick att beställa i Europa, för bilar utan årtal i modellnamnet: "från 2021" eller "2021–2025".
const period = (c) => !c.fran ? "" : c.fran > new Date().getFullYear() ? `väntas ${c.fran}` : !c.till ? carSandbox.window.voltladdOppet(`från ${c.fran}`) : c.till === c.fran ? `${c.fran}` : `${c.fran}–${c.till}`;
// Åren varje annat utseende gäller: "Före 2023" → [0, 2022] och "Från 2021" → [2021, 9999].
const lookYears = (when) => {
  if (!when) return [9999, 0]; // beror inte på året
  const m = /^(Före|Från) (20\d\d)$/.exec(when);
  if (!m) throw new Error(`Okänt årtal för bilden: ${when}`);
  return m[1] === "Före" ? [0, m[2] - 1] : [+m[2], 9999];
};
// Kommer man från en sökning med årtal (ladda-…#2022), eller ändras årtalet i adressen, byter den stora och den lilla
// bilden plats när den lilla är från det året. Året följer också med till kalkylatorn.
const LOOK_SCRIPT = `
      <script>
      (function () {
        var big = document.querySelector("#bil-svep .car-img"), li = document.querySelector(".car-looks li");
        if (!big || !li) return;
        var img = li.querySelector("img"), txt = li.querySelector("small"), note = document.querySelector(".intro-car .ai-note");
        var nu = /modellen (.+)\\.$/.exec(note.textContent)[1], ny = txt.textContent.toLowerCase(), namn = big.alt.replace(/ \\(bilden.*$/, ""), bas = note.textContent;
        var src = [big.getAttribute("src"), img.getAttribute("src")];
        function visa() {
          if (!big.isConnected) return removeEventListener("hashchange", visa);
          var m = /^#(20\\d\\d)$/.exec(location.hash), byt = !!m && +m[1] >= +li.getAttribute("data-fran") && +m[1] <= +li.getAttribute("data-till");
          var stor = byt ? ny : nu, liten = byt ? nu : ny, knapp = document.querySelector(".cp-go");
          if (big.getAttribute("src") !== src[+byt]) { big.src = src[+byt]; img.src = src[+!byt]; }
          big.alt = namn + " (bilden visar modellen " + stor + ")"; img.alt = namn + ", " + liten;
          txt.textContent = liten.charAt(0).toUpperCase() + liten.slice(1);
          note.textContent = bas.replace("modellen " + nu, "modellen " + stor);
          if (knapp) knapp.href = knapp.getAttribute("href").replace(/&ar=\\d+/, "") + (m ? "&ar=" + m[1] : "");
        }
        visa();
        addEventListener("hashchange", visa);
        document.addEventListener("DOMContentLoaded", visa);
      })();
      </script>`.replace(/\\\\/g, "\\");
// andra i cars.js: samma bil med ett annat utseende, som en liten bild med årtal under den stora.
const otherLooks = (c) => !c.andra ? "" : `
      <ul class="car-looks" aria-label="Andra utseenden">${c.andra.map(([when, bild, text = when]) => {
  const f = `bilder/${bild}.webp`;
  if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`Bilden ${f} saknas (${c.id})`);
  return `<li data-fran="${lookYears(when)[0]}" data-till="${lookYears(when)[1]}"><img src="${f}" width="600" height="250" alt="${esc(`${carName(c)}, ${text.toLowerCase()}`)}" loading="lazy"><small>${text}</small></li>`;
}).join("")}</ul>${LOOK_SCRIPT}`;
const AI_NOTES = `<p class="ai-note">Illustrationerna är AI-genererade.</p>`;
// Bilbilder i bilder/ (från användaren), angivna med "bild" i cars.js. Bygget stannar om en fil saknas.
const carImg = (c, small, attrs) => {
  if (!c.bild) return "";
  const f = `bilder/${c.bild}${small ? "-liten" : ""}.webp`;
  if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`Bilden ${f} saknas (${c.id})`);
  return `<img src="${f}" width="${small ? 176 : 600}" height="${small ? 73 : 250}" ${attrs}>`;
};

// Det lilla tillägget gör att 48,5 som blivit 48,4999… i flyttalen avrundas uppåt, som alla andra halvor.
const fmt = (v, d = 0) => (v + Math.sign(v) * 1e-9).toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------- Gemensamma delar ----------

// Loggan: blixten i laddringen (scripts/logga.js) och namnet med ".nu" i grått.
const LOGO_NAME = `<span class="logo-name">${NAME.replace(".nu", '<span class="logo-nu">.nu</span>')}</span>`;
const LOGO = `<svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true">${require("./logga.js")}</svg>`;

// Adresser utan .html: www.elladda.nu/bilar i stället för /bilar.html.
// GitHub Pages serverar bilar.html på /bilar, så filerna heter fortfarande .html.
const pageUrl = (file) => SITE + "/" + (file === "index.html" ? "" : file.replace(/\.html$/, ""));
const cleanLinks = (html) =>
  html.replace(/href="(\/?)([a-z0-9-]+)\.html((?:\?[^"#]*)?(?:#[^"]*)?)"/g, (m, slash, name, hash = "") =>
    name === "index" ? `href="${slash || "./"}${hash}"` : `href="${slash}${name}${hash}"`
  );

function head({ title, description, file, abs, ogImage, css = "" }) {
  const p = abs ? "/" : "";
  const url = pageUrl(file);
  return `<!DOCTYPE html>
<html lang="sv">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  ${file === "404.html" ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${NAME}">
  <meta property="og:locale" content="sv_SE">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${SITE}/${ogImage || "og.png"}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#0f766e">
  <link rel="icon" href="${p}favicon.ico" sizes="48x48">
  <link rel="icon" href="${p}favicon-96.png" type="image/png" sizes="96x96">
  <link rel="icon" href="${p}favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="${p}apple-touch-icon.png">
  <link rel="manifest" href="${p}site.webmanifest">
  <script>
    (function () {
      try { if ((JSON.parse(localStorage.getItem("voltladd-settings-v1")) || {}).car || /^#(bil=|dela&)/.test(location.hash)) document.documentElement.classList.add("ater"); } catch (e) {}
      var d = document.documentElement, K = "voltladd-theme", mq = window.matchMedia && matchMedia("(prefers-color-scheme: dark)");
      function saved() { try { var t = localStorage.getItem(K); return t === "light" || t === "dark" ? t : null; } catch (e) { return null; } }
      function apply(t) {
        d.setAttribute("data-theme", t);
        var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === "dark" ? "#07110f" : "#0f766e";
        document.querySelectorAll("[data-set-theme]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-set-theme") === t)); });
      }
      // Safari på iPhone (iOS 26) färgar fältet med klockan efter det som ligger överst på sidan. Den genomskinliga
      // toppen läses bara av en gång, så .topp-farg i style.css ligger över den med en hel färg. En ny kopia vid
      // byte av läge får Safari att läsa av färgen igen.
      function retint() {
        var t = document.querySelector(".topp-farg");
        if (t) t.replaceWith(t.cloneNode(false));
        var b = document.querySelector(".bott-farg");
        if (b) b.replaceWith(b.cloneNode(false));
      }
      apply(saved() || (mq && mq.matches ? "dark" : "light"));
      if (mq && mq.addEventListener) mq.addEventListener("change", function (e) { if (!saved()) { apply(e.matches ? "dark" : "light"); retint(); } });
      document.addEventListener("DOMContentLoaded", function () { apply(d.getAttribute("data-theme")); });
      // Linjen under toppen visas bara när sidan är nerrullad.
      function rullad() { d.classList.toggle("rullad", window.scrollY > 4); }
      window.addEventListener("scroll", rullad, { passive: true });
      document.addEventListener("DOMContentLoaded", rullad);
      // Vid omladdning börjar sidan högst upp. Annars hoppar webbläsaren till den gamla platsen innan
      // elpriserna har hämtats, och hamnar fel. En del webbläsare hoppar ändå, även flera gånger medan
      // sidan växer, så den hålls högst upp tills besökaren rör den (högst 5 s). Länkar med # rörs inte.
      try {
        var nav = performance.getEntriesByType("navigation")[0];
        if (nav && nav.type === "reload" && !location.hash) {
          var acts = ["touchstart", "wheel", "keydown", "mousedown"];
          var top = function () { if (window.scrollY > 0) window.scrollTo(0, 0); };
          var stop = function () {
            window.removeEventListener("scroll", top);
            acts.forEach(function (n) { window.removeEventListener(n, stop, true); });
          };
          history.scrollRestoration = "manual";
          window.addEventListener("pagehide", function () { history.scrollRestoration = "auto"; });
          window.addEventListener("scroll", top);
          acts.forEach(function (n) { window.addEventListener(n, stop, { capture: true, passive: true }); });
          setTimeout(stop, 5000);
        }
      } catch (e) { /* äldre webbläsare */ }
      document.addEventListener("touchstart", function () {}, { passive: true }); // Safari på iPhone: slår på :active i style.css
      document.addEventListener("click", function (e) {
        var b = e.target.closest && e.target.closest("[data-set-theme]"), t = b && b.getAttribute("data-set-theme");
        if (!t || t === d.getAttribute("data-theme")) return;
        try { localStorage.setItem(K, t); } catch (err) {}
        apply(t); retint();
      });
      // Sidfoten syns: då får ytan längst ner på skärmen samma gröna (se .bott-farg i style.css).
      document.addEventListener("DOMContentLoaded", function () {
        var fot = document.querySelector(".site-footer");
        if (fot && window.IntersectionObserver) new IntersectionObserver(function (e) {
          d.classList.toggle("vid-fot", e[e.length - 1].isIntersecting);
        }).observe(fot);
      });
      // Menyn (tre streck): öppna/stäng, stäng med Esc, klick utanför eller val av länk.
      function menu(open) {
        var btn = document.querySelector(".menu-toggle"), m = document.getElementById("site-menu");
        if (!btn || !m) return;
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        btn.setAttribute("aria-label", open ? "Stäng meny" : "Meny");
        m.hidden = !open;
        // På mobilen täcker menyn hela sidan: då ska sidan bakom varken skrolla eller gå att nå.
        var full = open && matchMedia("(max-width: 760px)").matches;
        d.classList.toggle("menu-open", full);
        document.querySelectorAll("main, .site-footer").forEach(function (el) { el.inert = full; });
      }
      if (window.matchMedia) {
        var menuMq = matchMedia("(max-width: 760px)");
        if (menuMq.addEventListener) menuMq.addEventListener("change", function () { menu(false); });
      }
      document.addEventListener("click", function (e) {
        if (!e.target.closest) return;
        var btn = document.querySelector(".menu-toggle");
        if (!btn) return;
        var isOpen = btn.getAttribute("aria-expanded") === "true";
        if (e.target.closest(".menu-toggle")) { menu(!isOpen); return; }
        if (isOpen && (!e.target.closest(".site-menu") || e.target.closest(".site-menu a"))) menu(false);
      });
      document.addEventListener("keydown", function (e) {
        var btn = document.querySelector(".menu-toggle");
        if (e.key === "Escape" && btn && btn.getAttribute("aria-expanded") === "true") { menu(false); btn.focus(); }
      });
      // Frågor, "Så räknar vi" och bilmärkena vecklas ut och ihop mjukt. Görs här eftersom Safari inte kan
      // animera till innehållets höjd med bara CSS. Trycker man igen mitt i vänder rörelsen där den är.
      window.vik = function (el, open) {
        // Beräknad höjd, inte den synliga: korten skalas lite när de glider in vid skroll.
        var high = function () { return parseFloat(getComputedStyle(el).height) || 0; };
        var from = high(), kids = [].slice.call(el.children, 1);
        var see = el._vik && kids[0] ? getComputedStyle(kids[0]).opacity : open ? 0 : 1;
        if (el._vik) { el._vik.forEach(function (a) { a.onfinish = null; a.cancel(); }); el._vik = null; }
        el.classList.toggle("viker", !open);
        if (!el.animate || !window.matchMedia || matchMedia("(prefers-reduced-motion: reduce)").matches) {
          el.open = open; el.classList.remove("viker"); return;
        }
        el.open = open;
        var to = high();
        el.open = true;
        el.style.overflow = "hidden";
        var t = { duration: Math.min(550, 320 + Math.abs(to - from) * .25), easing: "cubic-bezier(.32,.72,0,1)", fill: "both" };
        var size = el.animate([{ height: from + "px", boxSizing: "border-box" }, { height: to + "px", boxSizing: "border-box" }], t);
        el._vik = [size].concat(kids.map(function (k) { return k.animate([{ opacity: see }, { opacity: open ? 1 : 0 }], t); }));
        size.onfinish = function () {
          el.open = open;
          el.classList.remove("viker");
          el.style.overflow = "";
          el._vik.forEach(function (a) { a.cancel(); });
          el._vik = null;
        };
      };
      document.addEventListener("click", function (e) {
        var s = e.target.closest && e.target.closest(".faq > summary, .calc-info > summary, .more-set > summary");
        if (!s || e.defaultPrevented) return;
        e.preventDefault();
        var el = s.parentNode;
        window.vik(el, !el.open || el.classList.contains("viker"));
      });
      // Sidfoten på mobilen: rubrikerna blir knappar som fäller ut sina länkar. På dator, och utan skript, syns allt.
      document.addEventListener("DOMContentLoaded", function () {
        var nav = document.querySelector(".footer-nav");
        if (!nav || !window.matchMedia) return;
        var mq = matchMedia("(max-width: 760px)");
        function fold() {
          nav.classList.toggle("fold", mq.matches);
          nav.querySelectorAll(".footer-col").forEach(function (col) {
            var h = col.querySelector("h2"), name = h.textContent;
            col.classList.remove("open");
            h.textContent = mq.matches ? "" : name;
            if (!mq.matches) return;
            var b = document.createElement("button");
            b.type = "button"; b.textContent = name; b.setAttribute("aria-expanded", "false");
            b.addEventListener("click", function () { b.setAttribute("aria-expanded", String(col.classList.toggle("open"))); });
            h.appendChild(b);
          });
        }
        fold();
        if (mq.addEventListener) mq.addEventListener("change", fold);
      });
      // Innehållsförteckningen markerar avsnittet man läser (syns bara på breda skärmar, där den följer med).
      document.addEventListener("DOMContentLoaded", function () {
        var links = [].slice.call(document.querySelectorAll(".toc a[href^='#']"));
        if (!links.length || !window.IntersectionObserver) return;
        var heads = links.map(function (a) { return document.getElementById(a.getAttribute("href").slice(1)); });
        var io = new IntersectionObserver(function () {
          var on = -1;
          heads.forEach(function (h, i) { if (h && h.getBoundingClientRect().top < innerHeight * .4) on = i; });
          links.forEach(function (a, i) { a.classList.toggle("har", i === on); });
        }, { rootMargin: "0px 0px -60% 0px", threshold: [0, 1] });
        heads.forEach(function (h) { if (h) io.observe(h); });
      });
      // Loggan "laddar": hover/fokus på dator, tryck på mobil. Pågår den redan får den spela klart.
      // Trycker man på en annan sida än startsidan fylls ringen först, lite snabbare, och sedan byts sidan.
      var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      function zap(a) {
        if (still || !a || a.classList.contains("zap")) return;
        a.classList.add("zap");
        setTimeout(function () { a.classList.remove("zap"); }, 1300);
      }
      function logo(e) { return e.target.closest && e.target.closest(".logo"); }
      document.addEventListener("mouseover", function (e) {
        var a = logo(e);
        if (a && !(e.relatedTarget && a.contains(e.relatedTarget))) zap(a);
      });
      document.addEventListener("focusin", function (e) { var a = logo(e); if (a && a.matches(":focus-visible")) zap(a); });
      function same(a) { return a.pathname.replace(/index([.]html)?$/, "") === location.pathname.replace(/index([.]html)?$/, ""); }
      document.addEventListener("pointerdown", function (e) { var a = logo(e); if (a && e.pointerType !== "mouse" && same(a)) zap(a); });
      document.addEventListener("click", function (e) {
        var a = logo(e);
        if (!a || still || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        if (same(a)) { e.preventDefault(); zap(a); window.scrollTo({ top: 0, behavior: "smooth" }); }
        else { e.preventDefault(); byt(a); }
      });
      var byter = false;
      function byt(a) {
        if (byter) return;
        byter = true;
        if (window.fetch) fetch(a.href).catch(function () { /* ok */ }); // hämtas medan ringen fylls
        a.classList.remove("zap");
        a.getBoundingClientRect(); // börjar om från början om den redan pågick
        a.classList.add("zap", "byter");
        setTimeout(function () { location.href = a.href; }, 700);
        setTimeout(function () { byter = false; a.classList.remove("zap", "byter"); }, 4000);
      }
      // Tillbaka med bakåtknappen: loggan ska gå att trycka på direkt.
      addEventListener("pageshow", function (e) {
        if (!e.persisted) return;
        var a = document.querySelector(".logo");
        byter = false;
        if (a) a.classList.remove("zap", "byter");
      });
    })();
  </script>
  <link rel="preload" href="${p}typsnitt/schibsted-grotesk.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${p}${ver("style.css")}">${css}
  <script>
    // Besöksstatistik: /bilar.html och /bilar räknas som samma sida.
    window.goatcounter = { path: function (p) { return p.replace(/(^|\\/)index\\.html(?=$|\\?)/, "$1").replace(/\\.html(?=$|\\?)/, ""); } };
  </script>
  <script>
    // Räknar att en funktion används, högst en gång per sidvisning. Vad som väljs skickas inte med.
    (function () {
      var namn = { car: "kalkylator", "jf-1": "jamforelse", "jf-2": "jamforelse", "ar-car": "elbilsaret", "eb-car": "bensin", "ls-place": "karta" }, klart = {};
      ["input", "change"].forEach(function (typ) { document.addEventListener(typ, function (e) {
        var n = namn[e.target.id];
        if (!n || klart[n] || !window.goatcounter || !window.goatcounter.count) return;
        klart[n] = true;
        window.goatcounter.count({ path: "anvander-" + n, title: "Använder: " + n, event: true });
      }); });
    })();
  </script>
  <script data-goatcounter="https://elladda.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
</head>`;
}

function header(active, abs) {
  const p = abs ? "/" : "";
  // Startsidan länkas som ./ (eller /) så att adressfältet visar www.elladda.nu/ utan index.html.
  // bred: länken visas bara när toppen är bred nog. På mobilen finns den i menyn.
  const link = (href, label, key, cls) =>
    `<a${cls ? ` class="${cls}"` : ""} href="${href === "index.html" ? p || "./" : p + href}"${active === key ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<div class="topp-farg" aria-hidden="true"></div>
  <header class="site-header">
    <div class="wrap header-inner">
      <a class="logo" href="${p || "./"}">${LOGO}${LOGO_NAME}</a>
      <nav>
        ${link("index.html", "Kalkylator", "start")}
        ${link("elpris-imorgon.html", "Elpris imorgon", "imorgon", "bred")}
        ${link("bilar.html", "Elbilar", "bilar", "bred")}
        ${link("guide.html", "Guider", "guide", "bred")}
        ${link("laddstationer.html", "Karta", "karta")}
      </nav>
      <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-menu" aria-label="Meny">
        <span class="menu-bars" aria-hidden="true"><span></span><span></span></span>
      </button>
      <div class="site-menu" id="site-menu" hidden>
        <nav class="menu-nav" aria-label="Meny">
          ${linkGroups(abs, "meny")}
        </nav>
        <div class="theme-toggle" role="group" aria-label="Utseende">
          <span class="theme-label" aria-hidden="true">Utseende</span>
          <span class="theme-seg"><button type="button" data-set-theme="light" aria-pressed="false">Ljust</button><button type="button" data-set-theme="dark" aria-pressed="false">Mörkt</button></span>
        </div>
      </div>
    </div>
  </header>`;
}

const LINK_GROUPS = [
  ["Elpris", [["elpris-se1.html", "SE1 Luleå"], ["elpris-se2.html", "SE2 Sundsvall"], ["elpris-se3.html", "SE3 Stockholm"], ["elpris-se4.html", "SE4 Malmö"], ["elpris-imorgon.html", "Elpris imorgon"], ["nar-ar-elen-billigast.html", "När är elen billigast?"], ["elpris-historik.html", "Elprishistorik"], ["elbilsaret-2026.html", "Elbilsåret 2026"]]],
  ["Räkna och jämför", [["index.html", "Kalkylator"], ["vad-kostar-det-att-ladda-elbil.html", "Vad kostar det att ladda?"], ["bilar.html", "Alla elbilar"], ["jamfor-elbilar.html", "Jämför elbilar"], ["snabbladdning.html", "Snabbladdning"], ["elbil-eller-bensinbil.html", "Elbil eller bensinbil?"], ["laddstationer.html", "Laddstationer – karta"]]],
  ["Guider", [["guide.html", "Ladda billigt"], ["laddbox.html", "Laddbox"], ["elavtal-elbil.html", "Välja elavtal"], ["effektavgift.html", "Effektavgift"], ["ladda-bostadsratt.html", "Ladda i bostadsrätt"], ["elbil-vinter.html", "Elbil på vintern"]]],
  [NAME, [["om.html", "Om sajten"], ["om.html#kontakt", "Kontakt"]]]
];
// Samma länkar i sidfoten och i menyn (id-prefixet skiljer dem åt).
function linkGroups(abs, prefix) {
  const p = abs ? "/" : "";
  return LINK_GROUPS.map(([title, links], i) => `<div class="footer-col">
          <h2 id="${prefix}-${i}">${title}</h2>
          <ul aria-labelledby="${prefix}-${i}">
            ${links.map(([href, text]) => `<li><a href="${href === "index.html" ? (abs ? "/" : "./") : p + href}">${text}</a></li>`).join("\n            ")}
          </ul>
        </div>`).join("\n        ");
}

function footer(abs) {
  const p = abs ? "/" : "";
  const cols = linkGroups(abs, "fot");
  return `<div class="bott-farg" aria-hidden="true"></div>
  <footer class="site-footer">
    <div class="wrap">
      <a class="footer-logo" href="${p || "./"}">${LOGO}${LOGO_NAME}</a>
      <div class="footer-fine">
        <p class="footer-vem"><a href="${p}om.html#kontakt">Kontakta oss</a></p>
        <p>Elpriser från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>. Elpriserna visas utan nätavgift och skatt. Kalkylatorns kostnader räknas med 80 öre/kWh för nätavgift, energiskatt och påslag om du inte väljer nätbolag eller ändrar det. Beräkningarna är uppskattningar.</p>
${HAS_ADS ? `        <p>Sajten innehåller annonslänkar och kan få provision. <a href="${p}om.html#annonslankar">Läs mer</a>.</p>
` : ""}      </div>
      <nav class="footer-nav" aria-label="Sidfot">
        ${cols}
      </nav>
      <p class="footer-copy">© ${new Date().getFullYear()} ${NAME}. Texter, design och kod får inte kopieras utan tillstånd.</p>
    </div>
  </footer>`;
}

// Brödsmulor för Google (BreadcrumbList). Bilsidor: Start › Alla bilar › bilen.
const CRUMBS = {
  "bilar.html": "Alla elbilar", "jamfor-elbilar.html": "Jämför elbilar", "elpris-imorgon.html": "Elpris imorgon", "elpris-historik.html": "Elprishistorik", "elbilsaret-2026.html": "Elbilsåret 2026",
  "vad-kostar-det-att-ladda-elbil.html": "Vad kostar det att ladda?", "nar-ar-elen-billigast.html": "När är elen billigast?",
  "elpris-se1.html": "Elpris SE1", "elpris-se2.html": "Elpris SE2", "elpris-se3.html": "Elpris SE3", "elpris-se4.html": "Elpris SE4",
  "ladda-bostadsratt.html": "Ladda i bostadsrätt", "elbil-eller-bensinbil.html": "Elbil eller bensinbil", "elbil-vinter.html": "Elbil på vintern", "snabbladdning.html": "Snabbladdning",
  "effektavgift.html": "Effektavgift", "elavtal-elbil.html": "Elavtal för elbil", "laddbox.html": "Laddbox", "guide.html": "Guide", "om.html": "Om sajten", "laddstationer.html": "Laddstationer"
};
function breadcrumbs(file, crumb) {
  const trail = [[NAME, SITE + "/"]];
  if (crumb) {
    const [marke, namn] = Array.isArray(crumb) ? crumb : [null, crumb];
    trail.push([CRUMBS["bilar.html"], pageUrl("bilar.html")]);
    if (marke) trail.push([marke, pageUrl(markesFil(marke))]);
    trail.push([namn, pageUrl(file)]);
  }
  else if (CRUMBS[file]) trail.push([CRUMBS[file], pageUrl(file)]);
  else return null;
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: trail.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item }))
  };
}
// Google visar ungefär 60 tecken av titeln: korta bort "| Elladda.nu" när titeln annars blir för lång.
const fitTitle = (t) => (t.length > 65 && t.endsWith(` | ${NAME}`) ? t.slice(0, -(NAME.length + 3)) : t);
function innehallsHash(html) {
  const del = (re) => (re.exec(html) || ["", ""])[1];
  const text = del(/<main[^>]*>([\s\S]*)<\/main>/).replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return require("crypto").createHash("md5").update([del(/<title>([^<]*)/), del(/name="description" content="([^"]*)/), text].join("\n")).digest("hex");
}
const pageDates = {}; // fil -> innehållshash, för lastmod i sitemap

function page({ file, title, description, active, body, scripts = "", abs = false, jsonld = null, ogImage = null, css = "", crumb = null }) {
  title = fitTitle(title);
  // Guiderna märks som artiklar med datumet då de senast sågs över.
  const artikel = GUIDE_DATES[file] && file !== "laddstationer.html" ? {
    "@context": "https://schema.org", "@type": "Article", headline: title.replace(` | ${NAME}`, ""), description, inLanguage: "sv-SE",
    dateModified: GUIDE_DATES[file], mainEntityOfPage: pageUrl(file), image: `${SITE}/${ogImage || "og.png"}`,
    author: { "@type": "Organization", name: NAME, url: SITE + "/" }, publisher: { "@type": "Organization", name: NAME, url: SITE + "/", logo: `${SITE}/icon-512.png` }
  } : null;
  const lds = [jsonld, artikel, file === "404.html" ? null : breadcrumbs(file, crumb)].filter(Boolean);
  const ld = lds.map((j) => `\n  <script type="application/ld+json">${JSON.stringify(j)}</script>`).join("");
  const html = `${head({ title, description, file, abs, ogImage, css })}
<body>
  ${header(active || { "elpris-imorgon.html": "imorgon", "bilar.html": "bilar" }[file], abs)}

${body}

  ${footer(abs)}${scripts}${scripts ? `\n  <script src="${ver("siffror.js")}"></script>` : ""}${ld}
</body>
</html>
`;
  const out = cleanLinks(html);
  fs.writeFileSync(path.join(ROOT, file), out);
  // Bara titeln, beskrivningen och texten i sidans egen del räknas: ändringar i menyn, sidfoten och koden ger inget nytt datum.
  pageDates[file] = innehallsHash(out);
  return file;
}

// Affiliatelänkar (Adtraction). Tom sträng = annonsrutan visas inte alls.
// ATT GÖRA: fyll i länkarna när Adtraction har godkänt kanalen, så syns rutorna igen.
const AFFILIATE = {
  elavtal: "", // knappen "Jämför elavtal"
  laddbox: ""  // knappen "Jämför laddboxar"
};
const adBox = (kind, title, text) => {
  const href = AFFILIATE[kind];
  if (!href) return "";
  const btn = kind === "laddbox" ? ["laddbox-btn", "Jämför laddboxar"] : ["compare-btn", "Jämför elavtal"];
  return `<aside class="card ad">
      <div>
        <span class="ad-label">Annonslänk</span>
        <h2>${title}</h2>
        <p>${text}</p>
      </div>
      <a class="btn ${btn[0]}" href="${esc(href)}" rel="sponsored nofollow noopener" target="_blank">${btn[1]}</a>
    </aside>`;
};
const ad = (title, text) => adBox("elavtal", title, text);
// Texterna om annonslänkar (sidfot och Om sajten) visas bara när någon länk är ifylld.
const HAS_ADS = Object.values(AFFILIATE).some(Boolean);

// Elområdesväljare: fyra rutor (radioknappar) med aktuellt pris och en klickbar karta över Sverige.
// Kartan: Natural Earth via entsoe-py (MIT), förenklad i scripts/elomraden.json. Priserna fylls i av omrade.js.
const AREA_MAP = JSON.parse(fs.readFileSync(path.join(__dirname, "elomraden.json"), "utf8"));
function areaPicker(selected, ownVat, day) {
  const items = Object.keys(AREAS).map((a) => `<label><input type="radio" name="area" value="${a}"${a === selected ? " checked" : ""}><span><span class="area-name"><b>${a}</b><span class="area-city">${AREAS[a].city}</span></span><span class="area-now" data-now="${a}"></span></span></label>`).join("\n              ");
  const paths = Object.keys(AREAS).map((a) => `<path id="am-${a}" data-area-map="${a}" d="${AREA_MAP.d[a]}"/>`).join("");
  return `<div class="area-pick"${day ? ` data-day="${day}"` : ""}${selected ? "" : " data-toggle"}>
            <div class="area-list" role="radiogroup" aria-labelledby="area-label">
              ${items}
            </div>
            <svg class="area-map" viewBox="0 0 ${AREA_MAP.w} ${AREA_MAP.h}" aria-hidden="true" focusable="false">${paths}</svg>
          </div>
          ${ownVat ? "" : `<button type="button" class="here-btn" id="area-here"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20.5 3.5 3.8 10.4l7 2.8 2.8 7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span><b>${selected ? "Hitta mitt elområde" : "Hitta elområde och temperatur"}</b><small>${selected ? "Hämtar också temperaturen. " : ""}Din plats skickas avrundad till SMHI och sparas inte.</small></span></button>
          <p class="hint here-msg" id="area-here-status" role="status"></p>
          <p class="hint area-las" id="area-las" hidden>Elområdet är låst till din plats. <button type="button">Välj själv</button></p>`}
          ${ownVat ? "" : `<label class="toggle check area-vat" hidden><span>Visa elområdenas priser inkl. moms</span><input type="checkbox" role="switch" id="area-vat" checked></label>`}
          <p class="area-note" hidden>Spotpris just nu, inkl. moms.</p>`;
}

function calculator(area) {
  return `<section class="calc-settings" aria-labelledby="settings-title">
      <h2 id="settings-title" class="visually-hidden">Inställningar</h2>
      <form id="settings" class="settings settings-split ny" autocomplete="off">
        <p class="reset-note" id="reset-note" role="status" hidden><span>Inställningarna är återställda.</span> <button type="button" class="ss-undo" id="settings-undo">Ångra</button> <span class="reset-count" id="reset-count" aria-hidden="true"></span></p>
        <div class="card settings-card settings-panel" id="area-card">
        <h3 class="step-n">Elområde. <span>Var laddar du?</span></h3>
        <div class="panel-head">
          <p class="panel-title">Inställningar</p>
          <button type="button" class="ss-collapse" data-collapse hidden>Fäll ihop <span aria-hidden="true">▴</span></button>
        </div>
        <div class="field">
          <span class="label area-label" id="area-label">Elområde</span>
          ${areaPicker(area)}
        </div>
        </div>

        <div class="card settings-summary" id="settings-summary" hidden>
          <div class="ss-text">
            <p class="ss-title">Inställningar</p>
            <p class="ss-line" id="settings-summary-text"></p>
          </div>
          <button type="button" class="btn btn-secondary ss-edit" id="settings-edit" aria-label="Ändra inställningar" aria-expanded="false" aria-controls="area-card car-card more-card" aria-describedby="settings-summary-text">Ändra</button>
        </div>

        <div class="card settings-card settings-panel collapsible" id="car-card" tabindex="-1">
        <h3 class="step-n">Bil. <span>Vilken kör du?</span></h3>
        <div class="field">
          <label class="label" for="car-search">Bilmodell</label>
          <div class="car-search-wrap">
            <input id="car-search" class="car-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="car-suggest" aria-describedby="car-search-status" placeholder="Skriv märke eller modell, t.ex. EX30" autocomplete="off" enterkeyhint="search" spellcheck="false">
            <button type="button" class="car-clear" id="car-clear" aria-label="Ta bort vald bil" hidden><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m8.2 8.2 7.6 7.6M15.8 8.2l-7.6 7.6" stroke="var(--fill)" stroke-width="2.1" stroke-linecap="round"/></svg></button>
            <ul id="car-suggest" class="car-suggest" role="listbox" aria-label="Förslag på bilar" hidden></ul>
          </div>
          <select id="car" name="car" hidden aria-hidden="true" tabindex="-1"></select>
          <p class="hint" id="car-search-status" role="status" aria-live="polite"></p>
          <span class="visually-hidden" id="car-chosen-sr" role="status" aria-live="polite"></span>
          <figure class="calc-photo" id="car-photo" hidden>
            ${CAR_OUTLINE("car-outline")}
            <img id="car-photo-img" class="car-img" width="600" height="250" alt="" hidden>
            <small class="ai-note" id="car-photo-ai" hidden>AI-genererad illustration</small>
          </figure>
        </div>

        <div class="field" id="custom-battery-field" hidden>
          <label class="label" for="battery">Batteristorlek (kWh)</label>
          <input id="battery" name="battery" type="number" min="5" max="250" step="0.1" value="60" inputmode="decimal">
        </div>

        </div>

        <div class="card settings-panel batt-card" id="batt-card">
          <div class="batt-head"><h3 class="panel-title">Batteri</h3><p id="batt-sum"></p></div>
          <div class="batt" id="batt">
            <div class="batt-bar" id="batt-bar">
              <input id="from" name="from" type="range" min="0" max="100" step="5" value="20" aria-label="Batteri nu, procent">
              <input id="to" name="to" type="range" min="0" max="100" step="5" value="80" aria-label="Ladda till, procent">
              <div class="batt-has" aria-hidden="true"><b></b></div>
              <div class="batt-new" aria-hidden="true"><i></i><b></b><b></b><i></i></div>
              <div class="batt-rest" aria-hidden="true"><b></b></div>
            </div>
          </div>
          <p class="hint batt-hint">Dra i kanterna: vänster är batteriet nu, höger är hur mycket du vill ladda till.</p>
          <div class="klar-falt" id="klar-falt">
            <span class="label" id="klar-label">Klar senast</span>
            <div class="segmented klar-seg" role="radiogroup" aria-labelledby="klar-label">
              <label><input type="radio" name="klar" value="" checked><span>Ingen</span></label>
              <label><input type="radio" name="klar" value="06:00"><span>06:00</span></label>
              <label><input type="radio" name="klar" value="07:00"><span>07:00</span></label>
              <label><input type="radio" name="klar" value="08:00"><span>08:00</span></label>
              <label><input type="radio" name="klar" value="egen"><span>Egen</span></label>
            </div>
            <div id="klar-egen" hidden><div class="ready-wrap is-empty"><input id="ready" name="ready" type="time" aria-label="Egen tid" aria-describedby="ready-hint"><span class="ready-ph" aria-hidden="true">Välj tid</span><svg class="ready-arrow" aria-hidden="true" width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1.5l5 5 5-5"/></svg><button type="button" class="ready-clear" id="ready-clear" aria-label="Ta bort klartiden" hidden>×</button></div></div>
            <p class="hint" id="ready-hint" hidden>Gäller varje dag tills du väljer Ingen.</p>
            <p class="power-cap" id="ready-varning" role="status" hidden></p>
          </div>
        </div>

        <div class="card settings-card settings-panel collapsible" id="more-card">
        <h3 class="panel-title" id="more-title">Fler inställningar</h3>
        <div class="grupper" id="more-set">
        <details class="more-set grupp" id="g-avtal">
        <summary><span>Elavtal och elnät<small id="g-avtal-text"></small></span></summary>
        <div class="more-set-body">
        <div class="field">
          <span class="label" id="contract-label">Elavtal</span>
          <div class="segmented contract-seg" role="radiogroup" aria-labelledby="contract-label">
            <label><input type="radio" name="contract" value="hour" checked><span>Kvartspris<small>Följer elpriset</small></span></label>
            <label><input type="radio" name="contract" value="month"><span>Månadspris<small>Rörligt</small></span></label>
            <label><input type="radio" name="contract" value="fixed"><span>Fast pris<small>Bundet</small></span></label>
          </div>
          <div class="input-unit contract-fixed" id="contract-fixed-field" hidden><input id="contract-fixed" name="contract-fixed" type="number" min="0" max="1000" step="0.1" placeholder="t.ex. 120" inputmode="decimal" aria-label="Ditt fasta elpris i öre per kWh inkl. moms" aria-describedby="contract-note"><span aria-hidden="true">öre/kWh</span></div>
          <small class="hint" id="contract-note">Priset ändras varje kvart. Kalkylatorn visar när det är billigast att ladda.</small>
          <small class="hint">Betalar du en fast månadsavgift för laddning, t.ex. i föreningen? <a href="ladda-bostadsratt.html#kostnad">Räkna på det här →</a></small>
        </div>
        <div class="field" id="effekt-field">
          <label class="label" for="effekt-bolag">Elnätsbolag</label>
          <select id="effekt-bolag" name="effekt-bolag" aria-describedby="effekt-hint"><option value="">Välj ditt nätbolag</option></select>
          <small class="hint" id="effekt-hint">Står på fakturan för elnätet och är ofta ett annat bolag än det du köper el av. Välj det, så räknar vi med rätt nätavgift och effektavgift.</small>
        </div>
        <div class="field">
          <label class="label" for="fees">Nätavgift, skatt och påslag</label>
          <div class="input-unit"><input id="fees" name="fees" type="number" min="0" max="500" step="0.1" value="80" placeholder="t.ex. 80" inputmode="decimal" aria-describedby="fees-hint"><span aria-hidden="true">öre/kWh</span></div>
          <small class="hint" id="fees-hint">Uppskattat för 2026 och 2027: ca 45 öre energiskatt, 26 öre nätavgift och 9 öre påslag, inkl. moms. I flera kommuner i norra Sverige är skatten 12 öre lägre. Lägg ihop dina egna belopp från elräkningen, utan fasta månadsavgifter och effektavgift.</small>
        </div>
        <div class="field" id="effekt-egen-field" hidden>
          <label class="label" for="effekt-egen">Effektavgift</label>
          <div class="input-unit"><input id="effekt-egen" name="effekt-egen" type="number" min="0" max="500" step="0.01" placeholder="t.ex. 50" inputmode="decimal" aria-describedby="effekt-egen-hint"><span aria-hidden="true">kr/kW</span></div>
          <small class="hint" id="effekt-egen-hint">Kronor per kW och månad, inkl. moms. Står på fakturan för elnätet.</small>
        </div>
        </div>
        </details>
        <details class="more-set grupp" id="g-hemma">
        <summary><span>Laddning hemma<small id="g-hemma-text"></small></span></summary>
        <div class="more-set-body">
        <div class="field" id="effekt-sakring-field">
          <label class="label" for="effekt-sakring">Huvudsäkring</label>
          <select id="effekt-sakring" name="effekt-sakring" aria-describedby="effekt-sakring-hint"><option value="">Vet inte</option><option value="16">16 A</option><option value="20">20 A</option><option value="25">25 A</option><option value="35">35 A</option></select>
          <small class="hint" id="effekt-sakring-hint">Står på fakturan för elnätet. Huset och bilen kan inte dra mer än säkringen klarar.</small>
        </div>
        <div class="field">
          <span class="label" id="power-label">Laddeffekt</span>
          <div class="segmented power-seg" role="radiogroup" aria-labelledby="power-label">
            <label><input type="radio" name="power-pick" value="2.3"><span>2,3 kW<small>Vanligt uttag</small></span></label>
            <label><input type="radio" name="power-pick" value="3.7"><span>3,7 kW<small>Laddbox 16 A</small></span></label>
            <label><input type="radio" name="power-pick" value="7.4"><span>7,4 kW<small>Laddbox 32 A</small></span></label>
            <label><input type="radio" name="power-pick" value="11" checked><span>11 kW<small>Vanligast laddbox</small></span></label>
            <label><input type="radio" name="power-pick" value="22"><span>22 kW<small>3-fas 32 A</small></span></label>
            <label><input type="radio" name="power-pick" value="custom"><span>Egen<small>Valfri kW</small></span></label>
          </div>
          <small class="hint" id="power-sakring" hidden></small>
          <p class="power-cap" id="power-cap" role="status" hidden></p>
          <select id="power" name="power" hidden aria-hidden="true" tabindex="-1">
            <option value="2.3">2,3 kW</option>
            <option value="3.7">3,7 kW</option>
            <option value="7.4">7,4 kW</option>
            <option value="11" selected>11 kW</option>
            <option value="22">22 kW</option>
            <option value="custom">Egen effekt</option>
          </select>
          <div class="custom-power" id="custom-power-field" hidden>
            <label class="label" for="power-custom">Egen laddeffekt (kW)</label>
            <input id="power-custom" name="power-custom" type="number" min="0.5" max="400" step="0.1" value="11" inputmode="decimal">
            <small class="hint" id="power-steg">Trefas: 6&nbsp;A ger 4,1&nbsp;kW, 8&nbsp;A 5,5&nbsp;kW, 10&nbsp;A 6,9&nbsp;kW, 13&nbsp;A 9&nbsp;kW och 16&nbsp;A 11&nbsp;kW.</small>
            <label class="toggle check"><span>Laddboxen ger likström (DC)</span><input type="checkbox" role="switch" id="power-dc" name="power-dc"></label>
            <small class="hint">Med en DC-laddbox styr inte bilens ombordladdare effekten, så kalkylatorn räknar med den effekt du anger, upp till vad bilen klarar i snitt.</small>
          </div>
          <div class="effekt-bast" id="effekt-bast" hidden>
            <p><span>Högsta möjliga laddeffekt</span><b id="effekt-hogst"></b></p>
            <p><span>Bästa laddeffekt</span><b id="effekt-bast-kw"></b></p>
            <small class="hint" id="effekt-bast-hint"></small>
          </div>
          <small class="hint">Laddar du på en snabbladdare? Där betalar du laddoperatörens pris, inte elpriset. <a href="snabbladdning.html">Räkna på snabbladdning →</a></small>
        </div>
        <div class="field" id="varme-field" hidden>
          <label class="label" for="varme">Uppvärmning</label>
          <select id="varme" name="varme" aria-describedby="varme-hint"><option value="">Välj uppvärmning</option><option value="fjarr">Fjärrvärme, ved eller pellets</option><option value="berg">Berg-, jord- eller sjövärme</option><option value="pump">Luft-vattenvärmepump</option><option value="luft">Luft-luftvärmepump och elelement</option><option value="franluft">Frånluftsvärmepump</option><option value="panna">Elpanna eller direktverkande el</option></select>
          <small class="hint" id="varme-hint"></small>
        </div>
        <div class="field" id="varme-kw-field" hidden>
          <label class="label" for="varme-kw">Uppvärmningens effekt (valfritt)</label>
          <div class="input-unit"><input id="varme-kw" name="varme-kw" type="number" min="0.1" max="30" step="0.1" inputmode="decimal" aria-describedby="varme-kw-hint"><span aria-hidden="true">kW</span></div>
          <small class="hint" id="varme-kw-hint">Elen som uppvärmningen drar i snitt under en timme, med elpatronen inräknad, vid temperaturen du räknar med. Lämnar du tomt gör vi en grov uppskattning från temperaturen för en vanlig villa.</small>
        </div>
        <div class="field" id="effekt-hus-field" hidden>
          <label class="label" for="effekt-hus">Husets högsta effekt utan elbil (valfritt)</label>
          <div class="input-unit"><input id="effekt-hus" name="effekt-hus" type="number" min="0.5" max="50" step="0.1" placeholder="5" inputmode="decimal" aria-describedby="effekt-hus-hint"><span aria-hidden="true">kW</span></div>
          <small class="hint" id="effekt-hus-hint">Med uppvärmningen inräknad. Finns ofta på nätbolagets Mina sidor eller på fakturan. Lämnar du tomt räknar vi med </small>
        </div>
        </div>
        </details>
        <details class="more-set grupp" id="g-temp">
        <summary><span>Temperatur och laddförluster<small id="g-temp-text"></small></span></summary>
        <div class="more-set-body">
        <div class="toggles">
          <label class="toggle" id="temp-rad"><span id="vinter">Räkna med temperatur <small id="temp-nu"></small></span><input type="checkbox" role="switch" id="winter" name="winter" aria-controls="temp-falt"></label>
          <div class="field temp-falt" id="temp-falt" hidden>
          <div class="field" id="winter-here-falt">
            <button type="button" class="here-btn" id="winter-here" aria-pressed="false"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9.5 13.8V5a2.5 2.5 0 0 1 5 0v8.8a4.5 4.5 0 1 1-5 0zM12 8v9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span><b>Använd temperaturen där jag är</b><small></small></span><svg class="here-ok" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m5 12.5 4.6 4.6L19 7.4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
            <small class="hint here-msg" id="winter-here-status" role="status"></small>
            <small class="hint">Din plats skickas bara till SMHI, avrundad till ungefär en kilometer, och sparas inte.</small>
          </div>
          <div class="field winter-field">
            <span class="label" id="winter-label">Vinter</span>
            <div class="segmented winter-seg" role="radiogroup" aria-labelledby="winter-label">
              <label><input type="radio" name="winter-level" value="mild" checked><span>Mild<small>runt 0 °C</small></span></label>
              <label><input type="radio" name="winter-level" value="cold"><span>Kall<small>−10 °C</small></span></label>
              <label><input type="radio" name="winter-level" value="harsh"><span>Sträng<small>−20 °C</small></span></label>
            </div>
            <small class="hint" id="winter-note"></small>
          </div>
          </div>
          <label class="toggle"><span>Räkna med laddförluster <small>ca 10 %, upp till 18 % på vintern</small></span><input type="checkbox" role="switch" id="losses" name="losses" checked></label>
        </div>
        </div>
        </details>
        <details class="more-set grupp" id="g-mil">
        <summary><span>Körsträcka<small id="g-mil-text"></small></span></summary>
        <div class="more-set-body">
        <div class="field mil-field">
          <label class="label" for="cmp-mil">Körsträcka</label>
          <div class="input-unit"><input data-mil id="cmp-mil" name="cmp-mil" type="number" min="0" max="2000" step="5" value="125" placeholder="t.ex. 125" inputmode="decimal" aria-describedby="mil-hint"><span aria-hidden="true">mil/månad</span></div>
          <small class="hint" id="mil-hint">Används för månads- och årskostnaden längre ner.</small>
        </div>
        </div>
        </details>
        </div>
        <div class="ss-foot">
          <button type="button" class="btn btn-secondary ss-done" data-collapse hidden>Spara och stäng</button>
          <button type="button" class="ss-reset" id="settings-reset">Återställ inställningar</button>
        </div>
        </div>
      </form>
    </section>

    <div id="status" class="status" role="status" aria-live="polite"></div>

    <section id="results" class="results" hidden>
      <p class="cheap-alert" id="cheap-alert" role="status" hidden></p>
      <article class="card pick-card" id="pick-card" hidden>
        <h2>Välj din bil</h2>
        <p>Välj bilmodell, så räknar vi ut vad laddningen kostar och när det är billigast att ladda.</p>
      </article>
      <div class="card result-grid car-only" id="result-card">
        <article class="stat stat-best" id="best-card">
          <div class="stat-head"><h2 id="best-title">Billigast idag/i natt</h2><span class="level level-low" id="best-level" hidden>Billigast just nu</span></div>
          <p class="big" id="cost-best">–</p>
          <p class="per-mil" id="best-mil" hidden></p>
          <p class="best-time" id="best-time" hidden></p>
          <p class="sub" id="cost-best-sub"></p>
        </article>
        <article class="stat" id="now-card">
          <div class="stat-head"><h2 id="now-title">Ladda nu</h2><span class="level" id="now-level" hidden></span></div>
          <p class="big" id="cost-now">–</p>
          <p class="per-mil" id="now-mil" hidden></p>
          <p class="sub" id="cost-now-sub"></p>
        </article>
      </div>

      <p class="summary car-only" id="summary"></p>
      <article class="card car-only del-card" id="del-card" aria-labelledby="del-title" hidden>
        <h2 id="del-title">Det här betalar du för</h2>
        <div class="segmented" id="del-val" style="--n:2" role="radiogroup" aria-label="Visa kostnaden för" hidden>
          <label><input type="radio" name="del-pass" value="best" checked><span>Billigast</span></label>
          <label><input type="radio" name="del-pass" value="now"><span>Ladda nu</span></label>
        </div>
        <div class="del-bar" id="del-bar" aria-hidden="true"></div>
        <ul class="del-rader" id="del-rader"></ul>
        <p class="hint" id="del-not"></p>
        <details class="calc-info"><summary>Så räknas kostnaden</summary><p class="hint fees-note" id="fees-note"></p></details>
      </article>
      <article class="card car-only" id="effekt-card" aria-labelledby="effekt-title" hidden>
        <h2 id="effekt-title" tabindex="-1">Effektavgift</h2>
        <div class="two-cols effekt-cols" id="effekt-cols">
          <div><h3 id="effekt-h1"></h3><p class="two-cost" id="effekt-v1"></p></div>
          <div><h3 id="effekt-h2"></h3><p class="two-cost" id="effekt-v2"></p></div>
        </div>
        <div class="effekt-nav" id="effekt-nav" hidden>
          <button type="button" id="effekt-hogre"><svg aria-hidden="true" width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1 1 8l7 7"/></svg></button>
          <span class="effekt-prickar" id="effekt-prickar" aria-hidden="true"></span>
          <button type="button" id="effekt-lagre"><svg aria-hidden="true" width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m1 1 7 7-7 7"/></svg></button>
        </div>
        <p class="two-low" id="effekt-rad"></p>
        <button type="button" class="btn btn-secondary effekt-byt" id="effekt-byt" hidden></button>
        <p class="hint effekt-ver" id="effekt-ver" hidden></p>
        <p class="hint" id="effekt-info"></p>
        <details class="calc-info" id="effekt-mer"><summary>Så räknar vi</summary><p class="hint" id="effekt-hur"></p></details>
        <p class="hint" id="effekt-lank" hidden>Priserna kontrollerades i december 2026 eller januari 2027. <a href="" rel="noopener" target="_blank">Se nätbolagets prislista</a></p>
        <p class="hint"><a href="effektavgift.html">Så fungerar effektavgiften</a></p>
      </article>
      <article class="card" id="chart-card">
        <div class="card-head">
          <h2>Elpriset idag och imorgon</h2>
        </div>
        <div class="pgraf" id="chart"></div>
        <ul class="chart-key" id="chart-key" hidden></ul>
        <p class="summary chart-best" id="chart-best" hidden></p>
        <p class="hint" id="chart-note"></p>
        <p class="hint price-stamp" id="price-stamp"></p>
        <h3 class="stats-sub" id="stats-title">Dagens elpris</h3>
        <div class="stats3">
          <div><span>Lägst</span><strong id="today-min">–</strong><small id="today-min-t"></small></div>
          <div><span>Snitt</span><strong id="today-avg">–</strong><small>per kWh</small></div>
          <div><span>Högst</span><strong id="today-max">–</strong><small id="today-max-t"></small></div>
        </div>
      </article>
      <div class="car-only" id="two">
        <button type="button" class="btn btn-secondary two-add" id="two-add">Jämför med en bil till</button>
        <article class="card" id="two-card" aria-labelledby="two-title" hidden>
          <h2 id="two-title" tabindex="-1">Jämför två elbilar</h2>
          <div class="field" id="two-pick" hidden>
            <label class="label" for="car2">Bilmodell</label>
            <select id="car2"></select>
          </div>
          <div class="two-cols" id="two-cols"></div>
          <small class="ai-note" id="two-ai" hidden>Illustrationerna är AI-genererade.</small>
          <p class="two-low" id="two-low"></p>
          <div class="two-both" id="two-both">
            <h3>Ladda båda efter varandra</h3>
            <p class="two-cost" id="two-sum"></p>
            <p class="best-time" id="two-time"></p>
            <p class="hint" id="two-basis"></p>
          </div>
          <p class="two-act"><button type="button" class="link-btn" id="two-change">Byt bil</button> <button type="button" class="link-btn" id="two-remove">Ta bort</button></p>
        </article>
      </div>

      <div class="share car-only" id="share">
        <button type="button" class="share-btn share-main" id="share-native" aria-expanded="false" aria-controls="share-more"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M12 14.5V2.8M8.2 6.4 12 2.6l3.8 3.8M8.5 9.8H7a2 2 0 0 0-2 2v7.4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7.4a2 2 0 0 0-2-2h-1.5"/></svg>Dela resultatet</button>
        <div class="share-more" id="share-more" hidden>
          <a class="share-btn" id="share-wa" href="#" target="_blank" rel="noopener">WhatsApp</a>
          <a class="share-btn" id="share-fb" href="#" target="_blank" rel="noopener" aria-label="Dela bilens sida på Facebook">Facebook <small>bara bilen</small></a>
          <a class="share-btn" id="share-mail" href="#">E-post</a>
          <button type="button" class="share-btn" id="share-copy">Kopiera länk</button>
        </div>
        <span class="share-done" id="share-done" role="status" aria-live="polite"></span>
      </div>
      <p class="hint save-tip car-only">Dina val sparas till nästa gång. Lägg gärna sidan på hemskärmen.</p>

      ${ad("Hitta ett elavtal med kvartspris", "Jämför elavtal och se vad du kan spara på laddningen.")}

      <article class="card" id="month-card" hidden>
        <h2>Elpriset per månad</h2>
        <p class="hint" id="month-hint"></p>
        <div class="mbars" id="month-bars"></div>
        <p class="summary" id="month-summary"></p>
        <p class="hint">Spotpris inkl. moms, utan nätavgift, energiskatt och påslag. <a href="elpris-historik.html${area ? `?omrade=${area}` : ""}">Se hela elprishistoriken →</a></p>
      </article>

      <article class="card car-only" id="compare-card">
        <h2>Lönar sig kvartspris för dig?</h2>
        <p class="hint">Vad laddningen hade kostat per månad med olika elavtal, räknat på elpriserna de senaste 30 dagarna och <button type="button" class="link-btn" data-goto="cmp-mil">körsträckan du angett</button>. Månadspriset är uppskattat och kan skilja sig från det på din faktura.</p>
        <ul class="cmp-rows" id="compare-rows"></ul>
        <p class="summary" id="compare-summary"></p>
        <p class="hint utan-effekt" hidden>Effektavgiften och fasta månadsavgifter ingår inte i beloppen här.</p>
        <details class="calc-info"><summary>Så räknar vi</summary><p class="hint" id="compare-note"></p></details>
        <p class="hint" id="compare-tip" hidden>Har ditt nätbolag effektavgift eller tidstariff kan det löna sig att ladda på natten även med ditt avtal. <a href="effektavgift.html">Läs om effektavgift</a> · <a href="elavtal-elbil.html">Vilket elavtal passar elbilen?</a></p>
      </article>

      <article class="card car-only" id="permil-card">
        <h2>Vad kostar en mil?</h2>
        <p class="hint">Elbilen jämfört med en bensin- och dieselbil, räknat på ditt elpris.</p>
        <form id="permil-form" class="cmp-form" autocomplete="off">
          <div class="field">
            <label class="label" for="pm-petrol">Bensinpris<span class="visually-hidden"> (kr/l)</span></label>
            <div class="input-unit" style="--u:4"><input id="pm-petrol" name="pm-petrol" type="number" min="0" max="50" step="0.1" value="18.3" inputmode="decimal"><span aria-hidden="true">kr/l</span></div>
          </div>
          <div class="field">
            <label class="label" for="pm-lpm">Bensinbil förbrukar<span class="visually-hidden"> (l/mil)</span></label>
            <div class="input-unit" style="--u:5"><input id="pm-lpm" name="pm-lpm" type="number" min="0.1" max="3" step="0.05" value="0.65" inputmode="decimal"><span aria-hidden="true">l/mil</span></div>
          </div>
          <div class="field">
            <label class="label" for="pm-diesel">Dieselpris<span class="visually-hidden"> (kr/l)</span></label>
            <div class="input-unit" style="--u:4"><input id="pm-diesel" name="pm-diesel" type="number" min="0" max="50" step="0.1" value="22" inputmode="decimal"><span aria-hidden="true">kr/l</span></div>
          </div>
          <div class="field">
            <label class="label" for="pm-dpm">Dieselbil förbrukar<span class="visually-hidden"> (l/mil)</span></label>
            <div class="input-unit" style="--u:5"><input id="pm-dpm" name="pm-dpm" type="number" min="0.1" max="3" step="0.05" value="0.55" inputmode="decimal"><span aria-hidden="true">l/mil</span></div>
          </div>
        </form>
        <ul class="cmp-rows" id="permil-rows"></ul>
        <p class="summary" id="permil-summary"></p>
        <p class="hint utan-effekt" hidden>Effektavgiften ingår inte i milkostnaden.</p>
        <p class="go"><a href="elbil-eller-bensinbil.html">Se hela jämförelsen per månad och år →</a></p>
        <details class="calc-info"><summary>Så räknar vi</summary><p class="hint">Elpriset räknas med nätavgift, skatt och påslag från dina inställningar ovan. Ändra bensin- och dieselpriset till dagens pris vid din mack.</p><p class="hint" id="permil-note"></p></details>
      </article>
    </section>`;
}

function areaCards(except) {
  return `<div class="area-grid">
        ${Object.keys(AREAS)
          .filter((a) => a !== except)
          .map((a) => `<a class="area-card" href="elpris-${a.toLowerCase()}.html"><strong>${a}</strong><span>${AREAS[a].city}, ${AREAS[a].city2}</span><small>Elpris idag →</small></a>`)
          .join("\n        ")}
      </div>`;
}

function carCards(list) {
  return `<div class="area-grid">
        ${list.map((c) => `<a class="area-card car-card${c.bild ? " has-img" : ""}" href="${carFile(c)}">${carImg(c, false, `class="card-img" style="view-transition-name:bil-${c.id}" alt="" loading="lazy"`)}<span class="card-brand">${c.brand}</span><strong class="car-model">${c.model}</strong><small>${period(c) ? `${period(c)} · ` : ""}${c.kwh.toLocaleString("sv-SE")} kWh →</small></a>`).join("\n        ")}
      </div>`;
}

// Vanliga frågor: synlig lista + FAQPage för Google.
const faqLd = (faq) => ({ "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a.replace(/<[^>]+>/g, "") } })) });
const faqHtml = (faq, title = "Vanliga frågor") => `<section class="more prose">
      <h2 id="fragor">${title}</h2>
      ${faq.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n      ")}
    </section>`;

const INDEX_FAQ = [
  ["Vilken tid på dygnet är det billigast att ladda?",
    `Oftast är elen billigast på natten, när förbrukningen är låg. Men det varierar – en blåsig eftermiddag kan vara billigare än natten. Elpriset sätts för varje kvart, och ${NAME} visar vilken period som är billigast idag och i natt för just din laddning.`],
  ["Vad kostar det att ladda en elbil?",
    `Det beror på batteriet och elpriset. En bil med 60 kWh batteri behöver ungefär 40 kWh från elnätet för att laddas från 20 till 80 procent, inklusive laddförluster. Med ett totalt elpris på ${EXPRIS_TXT} per kWh kostar det cirka ${fmt(40 * EXPRIS)} kronor. Välj din bil i kalkylatorn för att se vad det kostar med dagens elpris.`],
  ["Vilket elområde bor jag i?",
    `Sverige har fyra elområden: SE1 i norra Norrland (Luleå), SE2 i södra Norrland (Sundsvall), SE3 i Mellansverige (Stockholm och Göteborg) och SE4 i södra Sverige (Malmö). Ditt elområde står ofta på elräkningen, och du kan också fråga ditt elnätsbolag.`],
  ["Varför är elpriset olika i olika delar av Sverige?",
    "Det mesta av elen produceras i norr, medan förbrukningen är störst i söder. Ledningarna mellan områdena räcker inte alltid till, och södra Sverige påverkas mer av elpriserna i Danmark och Tyskland. Därför är elen ofta dyrare i SE3 och SE4."],
  ["När kommer morgondagens elpris?",
    `Morgondagens elpriser publiceras vanligtvis runt kl. 13. Då visar ${NAME} även de billigaste tiderna i natt och imorgon. <a href="elpris-imorgon.html">Se elpriset imorgon →</a>`],
  ["Ingår nätavgift och skatt i priserna?",
    `Nej, priserna i diagrammet är spotpriser från elbörsen. Kalkylatorn lägger på moms, nätavgift, energiskatt och elhandlarens påslag. Förvalet är 80 öre/kWh inkl. moms, varav energiskatten är 45 öre (33 öre för hushåll i vissa kommuner, främst i norra Sverige, som har rätt till nedsatt skatt). I SE1, där alla hushåll har rätt till det, är förvalet därför 68 öre. Väljer du ditt elnätsbolag räknar den med bolagets nätavgift. Under &rdquo;Elavtal och elnät&rdquo; i inställningarna kan du också skriva in beloppet från din elräkning.`]
];

const areaFaq = (area, info) => [
  [`Vad kostar elen idag i ${area}?`,
    `Dagens elpris i ${area} visas kvart för kvart i diagrammet ovan, tillsammans med dagens lägsta, högsta och genomsnittliga pris. Priserna är spotpriser från elbörsen, och nätavgift, energiskatt och elhandlarens påslag tillkommer.`],
  [`När är elen billigast i ${area}?`,
    `Oftast är elen billigast på natten och dyrast på morgonen och tidig kväll, när förbrukningen är som störst. Men det varierar från dag till dag. I diagrammet ovan ser du när det är billigast i ${area}, och väljer du bil räknar ${NAME} ut den billigaste tiden att ladda.`],
  [`Vilka orter ligger i elområde ${area}?`,
    `Elområde ${area} omfattar bland annat ${info.cities}. Gränserna följer elnätet och inte län eller kommuner, så om du är osäker står ditt elområde ofta på elräkningen.`],
  [`När kommer morgondagens elpris för ${area}?`,
    `Morgondagens elpriser publiceras vanligtvis runt kl. 13. Då visas de även här, och ${NAME} räknar ut den billigaste tiden att ladda i natt och imorgon. <a href="elpris-imorgon.html">Se elpriset imorgon →</a>`],
  [`Vad kostar det att ladda elbilen i ${area}?`,
    `Det beror på bilens batteri och när du laddar. En laddning från 20 till 80 procent av ett 60 kWh-batteri kräver ungefär 40 kWh från elnätet och kostar cirka ${fmt(40 * EXPRIS)} kronor vid ett totalt elpris på ${EXPRIS_TXT} per kWh. Välj din bil ovan för att se kostnaden med dagens elpris i ${area}.`]
];

const SCRIPT = `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("prisgraf.js")}"></script>\n  <script src="${ver("app.js")}"></script>\n  <script src="${ver("omrade.js")}"></script>`;
// Bilsidorna har ingen kalkylator, bara rutan med dagens kostnad (carPrice).
const CAR_SCRIPT = `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("app.js")}"></script>`;
const written = [];

// Elbilsåret 2026: årets billigaste och dyraste dygn per elområde, från dygnens snittpris (data/elpris.json).
const ARET = (() => {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, "data/elpris.json"), "utf8")), t0 = Date.parse(d.start + "T00:00:00Z"), ut = {};
  for (const a of Object.keys(AREAS)) {
    const ar = (y) => d[a].map((v, i) => ({ v: v * 1.25, ok: typeof v === "number", d: new Date(t0 + i * 864e5) })).filter((x) => x.ok && x.d.getUTCFullYear() === y);
    const snitt = (l) => l.reduce((s, x) => s + x.v, 0) / l.length, l = ar(2026), o = [...l].sort((x, y) => x.v - y.v);
    ut[a] = { lag: o[0], hog: o[o.length - 1], snitt: snitt(l), forra: snitt(ar(2025)) };
  }
  return ut;
})();
const arKr = (x, a) => `${fmt(40 * (x.v + (a === "SE1" ? 68 : 80)) / 100)}\u00a0kr`;
const arDag = (x) => `${x.d.getUTCDate()} ${MONTHS[x.d.getUTCMonth()]}`;

// ---------- Startsidan ----------

written.push(page({
  file: "index.html",
  // Ingen sidövergång till startsidan: den visas först när sparade val är inlästa (.ater).
  css: "\n  <style>@view-transition { navigation: none; }</style>",
  title: `När är det billigast att ladda elbilen? | ${NAME}`,
  description: "Se när det är billigast att ladda elbilen idag och i natt. Välj bil och elområde (SE1–SE4) för att räkna ut laddtid, pris och kostnad per mil.",
  active: "start",
  scripts: SCRIPT,
  jsonld: {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": SITE + "/#webbplats", name: NAME, alternateName: ["Elladda", "elladda.nu", "Elladd"], url: SITE + "/", inLanguage: "sv-SE", publisher: { "@id": SITE + "/#org" } },
      { "@type": "Organization", "@id": SITE + "/#org", name: NAME, url: SITE + "/", logo: SITE + "/icon-512.png" },
      faqLd(INDEX_FAQ)
    ]
  },
  body: `  <main class="wrap">
    <section class="intro">
      <h1>När är det billigast att ladda elbilen?</h1>
      <p><span class="intro-how">Välj elområde och bil. </span>Se bästa tiden och vad laddningen kostar.</p>
      <div class="intro-idag" id="intro-idag"></div>
      <p class="intro-trust">Gratis. Inget konto. Dina val sparas bara i din webbläsare.</p>
      <a class="hero-car" id="hero-car" href="bilar.html" hidden>
        <small class="car-pick">Vald bil</small>
        <span id="hero-car-name"></span>
        <small id="hero-car-years"></small>
        <img id="hero-car-img" class="car-img" width="600" height="250" alt="">
        ${AI_NOTE}
      </a>
      <section class="car-facts" id="car-facts" aria-labelledby="car-facts-name" hidden>
        <p class="car-pick">Vald bil</p>
        <h2 class="car-facts-head"><a id="car-facts-name" href="bilar.html"></a> <small id="car-facts-years"></small></h2>
        ${carSpecs(null)}
      </section>
    </section>

    ${calculator(null)}

    <section class="more">
      <a class="card ar-puff" href="elbilsaret-2026.html">
        <small>Elbilsåret 2026</small>
        <strong>Samma laddning: ${arKr(ARET.SE3.lag, "SE3")} eller ${arKr(ARET.SE3.hog, "SE3")}</strong>
        <span>Se årets billigaste och dyraste dag för din bil →</span>
      </a>
    </section>

    <section class="more">
      <h2 id="billigare">Så laddar du billigare</h2>
      <ol class="steps steps-swipe" tabindex="0" role="list" aria-labelledby="billigare">
        <li><strong>Ladda när elen är billig.</strong> Elpriset ändras varje kvart. Ofta är det billigast på natten, men inte alltid – ${NAME} visar när.</li>
        <li><strong>Ha ett elavtal som följer kvartspriset.</strong> Med ett kvartsprisavtal betalar du det faktiska priset när du laddar.</li>
        <li><strong>Schemalägg laddningen.</strong> Ställ in starttiden i bilens app eller i laddboxen så sköts det automatiskt.</li>
      </ol>
      <p class="go"><a href="guide.html">Så laddar du elbilen billigare hemma →</a></p>
      <p class="go"><a href="vad-kostar-det-att-ladda-elbil.html">Vad kostar det att ladda en elbil? →</a></p>
      <p class="go"><a href="nar-ar-elen-billigast.html">När på dygnet är elen billigast? →</a></p>
    </section>

    <section class="more" aria-labelledby="appen">
      <div class="card app-card">
        <div class="app-text">
          <p class="app-snart">Snart i App Store</p>
          <h2 id="appen">Elladda blir en app</h2>
          <p>Kalkylatorn, elpriserna och kartan i din iPhone, plus notiser, widgetar och statistik över dina laddningar.</p>
          <p class="hint">Gratis och utan konto. För iPhone med iOS 17 eller senare.</p>
        </div>
        ${["ljus", "mork"].map((l) => `<img class="app-bild app-${l}" src="${ver(`bilder/app-${l}.webp`)}" width="1120" height="1240" loading="lazy" decoding="async" alt="Elladdas app på två iPhone: billigaste laddtiden och kartan över laddstationer.">`).join("\n        ")}
      </div>
      <div class="card app-bara">
        <h3>Det här finns bara i appen</h3>
        <ul>
          <li><strong>Notiser</strong> Få en notis när den billigaste laddtiden börjar och en när bilen bör vara klar. Du väljer själv vilka du vill ha.</li>
          <li><strong>Widgetar</strong> Se den billigaste laddtiden eller elpriset just nu på hemskärmen och låsskärmen, utan att öppna appen.</li>
          <li><strong>Laddningen på låsskärmen</strong> Följ när bilen beräknas vara klar och vad det kostar. Syns också i Dynamic Island, på iPhone som har det.</li>
          <li><strong>Din statistik</strong> Se vad du har laddat för varje månad och ungefär vad du har sparat. Skriv in antalet kWh från laddboxen, så blir kostnaden säkrare.</li>
          <li><strong>Siri</strong> Fråga ”När är det billigast att ladda med Elladda?” och få svaret uppläst.</li>
        </ul>
        <p class="hint">Appen räknar på dina val. Den är inte kopplad till bilen eller laddboxen, så du startar laddningen själv.</p>
      </div>
    </section>

    ${faqHtml(INDEX_FAQ)}
  </main>`
}));

// ---------- Elområdessidor ----------

for (const [area, info] of Object.entries(AREAS)) {
  const file = `elpris-${area.toLowerCase()}.html`;
  written.push(page({
    file,
    title: `Elpris idag i ${area} – ${info.city} och ${info.city2} | ${NAME}`,
    description: `Se spotpriset per kvart i ${area}, bland annat i ${info.city} och ${info.city2}. Jämför dagens lägsta och högsta pris och räkna ut när det är billigast att ladda elbilen.`,
    active: "",
    scripts: SCRIPT,
    jsonld: { "@context": "https://schema.org", ...faqLd(areaFaq(area, info)) },
    body: `  <main class="wrap" data-area="${area}">
    <section class="intro">
      <p class="eyebrow">Elområde ${area}</p>
      <h1>Elpris idag i ${area} – när är det billigast att ladda?</h1>
      <p class="area-today" id="area-today" hidden></p>
      <p>Dagens elpriser för elområde ${area}, som bland annat omfattar ${info.cities}. Välj bil och laddnivå så räknar ${NAME} ut vad laddningen kostar och när det är billigast.</p>
    </section>

    ${calculator(area)}

    <section class="more prose">
      <h2>Om elområde ${area}</h2>
      <p>${info.text}</p>
      <p>Priserna ovan är spotpriser från elbörsen. Morgondagens priser publiceras vanligtvis runt kl. 13, och då visar ${NAME} även de billigaste timmarna i natt och imorgon.</p>
      <p><a href="elpris-imorgon.html?omrade=${area}">Se elpriset imorgon för ${area}, timme för timme →</a><br><a href="elpris-historik.html?omrade=${area}">Elprishistorik för ${area} – per månad och år →</a></p>
      <p><a href="guide.html">Tips: så laddar du elbilen billigast →</a></p>
    </section>

    <section class="more">
      <h2>Andra elområden</h2>
      ${areaCards(area)}
    </section>

    ${faqHtml(areaFaq(area, info), `Vanliga frågor om elpriset i ${area}`)}
  </main>`
  }));
}

// ---------- Bilsidor ----------

const LOSS = 0.9;
const PRICES = [1, 1.5, 2, 2.5]; // kr/kWh totalt
// Laddeffekt med hänsyn till bilen (samma regel som carPower i app.js):
// 11 och 22 kW är 3-fas; en bil som bara laddar på en fas får en fas av dem.
const carPower = (box, c) => {
  if (c.fas === 1) return Math.min(box === 11 ? 3.7 : box === 22 ? 7.4 : box, c.ac);
  if (c.fas === 2 && box <= 7.4) return Math.min(box, c.enfas || c.ac / 2);
  return Math.min(box, c.ac);
};
const hrs = (h) => {
  const m = h >= 10 ? Math.round(h * 2) * 30 : Math.round(h * 6) * 10;
  const H = Math.floor(m / 60), M = m % 60;
  return (H ? H + " h" : "") + (H && M ? " " : "") + (M ? M + " min" : "");
};

for (const c of CARS) {
  const name = carName(c), kort = carName(c, true);
  const extra = [carSandbox.window.voltladdExtra(c), period(c)].filter(Boolean).join(" · ");
  const e2080 = (c.kwh * 0.6) / LOSS;
  const eFull = c.kwh / LOSS;
  const perMil = (p) => (c.mil / LOSS) * p;
  const pBox = carPower(11, c);
  const kwTxt = (v) => fmt(v, v % 1 ? 1 : 0) + "\u00a0kW";
  const timeRows = [
    ["Laddbox 1\u2011fas 16\u00a0A", 3.7, carPower(3.7, c)],
    ...(c.fas ? [["Laddbox 1\u2011fas 32\u00a0A", 7.4, carPower(7.4, c)]] : []),
    ["Laddbox 3\u2011fas 16\u00a0A", 11, pBox],
    ...(c.ac > 11 || (c.fas === 1 && c.ac > 3.7) ? [["Laddbox 3\u2011fas 32\u00a0A", 22, carPower(22, c)]] : [])
  ];
  // Andra versioner av bilen har en annan inbyggd laddare (acAlt i cars.js).
  if (c.acAlt) {
    const box = c.acAlt > 11 ? ["Laddbox 3\u2011fas 32\u00a0A", 22] : c.acAlt > 7.4 ? ["Laddbox 3\u2011fas 16\u00a0A", 11] : ["Laddbox 1\u2011fas 32\u00a0A", 7.4];
    timeRows.push([`${box[0]}, version med ${kwTxt(c.acAlt)}`, box[1], c.acAlt]);
  }
  // Uttaget ligger sist, med varningen från kalkylatorn: en lång tid där är ingen rekommendation.
  timeRows.push(["Vanligt uttag", 2.3, 2.3]);
  // Så kort laddtid kräver en laddare som är starkare än de flesta (snitteffekt till batteriet 10–80 %).
  const dcKw = c.dc ? c.kwh * 0.7 / (c.dc / 60) : 0;
  const dcTxt = (c.dcNot ? ` ${c.dcNot}` : "") + (c.dcVal ? ` Det gäller bara bilar med uttag för snabbladdning (${c.uttag || "CCS"}), som är tillval.` : "") +
    (dcKw >= 250 ? ` Så kort tid kräver en laddare som klarar minst ${fmt(Math.ceil(dcKw / 10) * 10)} kW i snitt.` : "");
  const altTxt = c.acAlt ? ` Bilen finns även med ${kwTxt(c.acAlt)}, ${c.acNar || "beroende på årsmodell och utrustning"} – kontrollera vilken din har. I kalkylatorn byter du laddare under Laddeffekt i inställningarna.` : c.acKan ? ` Uppgifterna skiljer sig: det finns också källor som anger ${kwTxt(c.acKan)} för den här bilen. Då tar 20–80 % ungefär ${hrs(e2080 / c.acKan)}. Kontrollera vad som gäller för din.` : "";
  const faq = [
    [`Vad kostar det att ladda en ${kort}?`,
      `Att ladda en ${name} från 20 till 80 procent kräver ungefär ${fmt(e2080)} kWh från elnätet, inklusive laddförluster. Med ett totalt elpris på ${EXPRIS_TXT} per kWh kostar det cirka ${fmt(e2080 * EXPRIS)} kronor. En full laddning från tomt kostar cirka ${fmt(eFull * EXPRIS)} kronor vid samma pris. Det är räknat utan vinterpåslag. Vad det kostar med dagens elpris och dina egna val ser du i rutan överst på sidan.`],
    [`Hur lång tid tar det att ladda en ${kort} hemma?`,
      `Från 20 till 80 procent tar det ungefär ${hrs(e2080 / pBox)} med en laddbox på 11 kW${pBox < 11 ? (c.fas === 1 ? `, eftersom bilen bara laddar på en fas med ungefär ${fmt(pBox, 1)} kW` : `, eftersom bilen tar emot högst ungefär ${fmt(pBox, 1)} kW växelström`) : ""}, och ungefär ${hrs(e2080 / 2.3)} från ett vanligt uttag. En full laddning från tomt tar ungefär ${hrs(eFull / pBox)} med laddboxen.`],
    [`Hur snabbt kan man snabbladda en ${kort}?`,
      !c.dc ? `${name} kan inte snabbladda med likström (CCS eller CHAdeMO). Den laddar i stället med växelström, upp till ${fmt(c.ac, c.ac % 1 ? 1 : 0)} kW på en publik laddstolpe med Typ 2-uttag. Från 20 till 80 procent tar det då ungefär ${hrs(e2080 / c.ac)}.${c.snabbAc ? ` Versionen ${c.snabbAc} kan ta upp till 43 kW växelström på stolpar som klarar det.` : ""}` :
      `På en snabbladdare tar det ungefär ${c.dc} minuter att ladda ${name} från 10 till 80 procent under goda förhållanden. I kyla, med kallt batteri eller på en laddare med lägre effekt tar det längre tid.${dcTxt}`],
    [`Vad kostar det att köra en mil med en ${kort}?`,
      `Med en förbrukning på ungefär ${fmt(c.mil, 2)} kWh per mil kostar det cirka ${fmt(perMil(EXPRIS), 2)} kronor per mil vid ett totalt elpris på ${EXPRIS_TXT} per kWh, inklusive laddförluster men utan vinterpåslag. Vad det kostar med dagens elpris och dina egna val ser du i rutan överst på sidan.`]
  ];
  // Tre från samma märke och resten populära bilar från andra märken.
  const sameBrand = CARS.filter((o) => o !== c && o.brand === c.brand).slice(0, 3);
  const others = [...sameBrand, ...POPULAR.filter((o) => o !== c && o.brand !== c.brand)].slice(0, 6);
  written.push(page({
    file: carFile(c),
    crumb: harMarkessida(c.brand) ? [c.brand, name] : name,
    title: `${name} – laddkostnad${name.length > 38 ? "" : " och laddtid"}`, // Google visar ungefär 60 tecken
    description: [`Att ladda en ${name} från 20 till 80 % kostar cirka ${fmt(e2080 * EXPRIS)} kr vid ett totalpris på ${EXPRIS_TXT}/kWh. Se laddtid och kostnad per mil.`,
      `Vid ett totalpris på ${EXPRIS_TXT}/kWh kostar det cirka ${fmt(e2080 * EXPRIS)} kr att ladda en ${name} från 20 till 80 %. Se laddtiden.`].find((t, i) => i || t.length <= 160),
    active: "",
    scripts: CAR_SCRIPT,
    jsonld: {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
    },
    body: `  <main class="wrap" data-car="${c.id}">
    <section class="intro intro-car">
      <p class="eyebrow"><span>${c.brand}</span>${extra ? `<span class="car-years">${extra}</span>` : ""}</p>
      <h1>Vad kostar det att ladda en ${kort}?</h1>
      <p>Se vad laddningen kostar med dagens elpris och när det är billigast.</p>
${c.bild ? `      <div class="swipe" id="bil-svep">
        <div class="swipe-stage">${carImg(c, false, `class="car-img" style="view-transition-name:bil-${c.id}" alt="${carAlt(c)}" fetchpriority="high" draggable="false"`)}</div>
        ${swipeNav(c)}
      </div>
      ${aiNote(c)}${otherLooks(c)}
` : `      ${CAR_OUTLINE("car-outline")}
`}      ${carSpecs(c)}${c.drift ? `
      <p class="car-specs-note">${c.drift}.</p>` : ""}${c.prel ? `
      <p class="car-specs-note">Bilen har inte börjat levereras. Uppgifterna är preliminära, och förbrukning och räckvidd är uppskattade.</p>` : ""}${c.se ? `
      <p class="car-specs-note">${c.se === "nej" ? "Den här versionen har inte sålts officiellt i Sverige, men kan finnas här som privatimport" : `Bilen säljs inte i Sverige än, men väntas hit ${c.se}`}.</p>` : ""}
    </section>

    ${carPrice(c)}

    <section class="more prose">
      <h2>Laddkostnad för ${kort} vid olika elpriser</h2>
      <p>Totalpris per kWh inklusive nätavgift, energiskatt och moms. Beräknat med cirka 10 procent laddförluster och utan vinterpåslag. Rutan överst på sidan följer i stället dina egna val.</p>
      <div class="table-scroll">
        <table class="price-table">
          <thead><tr><th>Totalpris per kWh</th><th>20–80 %</th><th>0–100 %</th><th>Per mil</th></tr></thead>
          <tbody>
            ${PRICES.map((p) => `<tr><td>${fmt(p, 2)} kr/kWh</td><td>${fmt(e2080 * p)} kr</td><td>${fmt(eFull * p)} kr</td><td>${fmt(perMil(p), 2)} kr</td></tr>`).join("\n            ")}
          </tbody>
        </table>
      </div>

      <h2>Hur lång tid tar det att ladda en ${kort}?</h2>
      <p>Ungefärlig laddtid hemma${c.dc ? " och på snabbladdare" : ""}. ${name} kan ladda med upp till ${fmt(c.ac, c.ac % 1 ? 1 : 0)} kW växelström${c.fas === 1 ? " på en fas" : c.fas === 2 ? " på två faser" : ""}.${c.fas === 1 ? ` Eftersom bilen bara laddar på en fas får den ungefär ${fmt(pBox, 1)} kW från en vanlig laddbox på 3 × 16 A (11 kW). ${c.ac > 3.7 ? "Snabbare går det med en laddbox som ger 32 A på en fas. Det kan både en 1-fasladdbox och en 3-fasladdbox på 32 A göra, om elcentralen och huvudsäkringen klarar det." : c.acAlt > c.ac ? "En kraftigare laddbox hjälper bara om din bil har den starkare inbyggda laddaren." : "En kraftigare laddbox gör ingen skillnad, eftersom bilen inte tar emot mer."}` : c.enfas ? ` En 1-fasladdbox på 32 A och en vanlig laddbox på 3 × 16 A (11 kW) laddar ungefär lika snabbt, ${fmt(c.enfas, 1)} kW.` : c.fas === 2 ? ` En 1-fasladdbox ger högst ungefär ${fmt(c.ac / 2, 1)} kW, även på 32 A, så en vanlig laddbox på 3 × 16 A laddar snabbast.` : ""}${altTxt}${c.snabbAc ? ` Versionen ${c.snabbAc} kan ta upp till 43 kW växelström på publika stolpar som klarar det. Hemma gör det ingen skillnad.` : ""} <a href="laddbox.html#bil=${c.id}">Så väljer du rätt laddbox →</a></p>
      <div class="table-scroll">
        <table class="price-table lb-table lb-times">
          <thead><tr><th>Laddning hemma</th><th>20–80 %</th><th>0–100 %</th></tr></thead>
          <tbody class="time-rows">
            ${timeRows.map(([label, box, kw]) => `<tr><td>${label}<small class="lb-limit">${kwTxt(box)}${kw < box ? ` – bilen tar ${kwTxt(kw)}` : ""}</small></td><td>${hrs(e2080 / kw)}</td><td>${hrs(eFull / kw)}</td></tr>`).join("\n            ")}
          </tbody>
          <thead class="lb-dc"><tr><th>Snabbladdning</th><th colspan="2">10–80 %</th></tr></thead>
          <tbody class="time-rows">
            <tr><td>Snabbladdare<small class="lb-limit">Likström</small></td><td colspan="2">${c.dc ? `${c.dc} min${c.dcVal ? `<small class="lb-limit">med ${c.uttag || "CCS"}-uttag (tillval)</small>` : ""}${c.dcNot ? `<small class="lb-limit">vid ${/\d+ (kW|V)/.exec(c.dcNot)[0].replace(" ", "\u00a0")}</small>` : ""}` : "går inte"}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="hint">Ladda inte regelbundet i ett vanligt uttag. Det är inte byggt för hög belastning i många timmar, och <a href="https://www.elsakerhetsverket.se/" rel="noopener" target="_blank">Elsäkerhetsverket</a> avråder från det. Hemma räknat med cirka 10 procent laddförluster. På vintern tar det längre tid.${c.dc ? ` Snabbladdningstiden gäller under goda förhållanden med varmt batteri – i <a href="elbil-vinter.html">kyla</a> eller på en svagare laddare tar det längre tid.${dcTxt}` : ""} Över 80 procent laddar bilen långsamt. Läs om <a href="snabbladdning.html">vad snabbladdning kostar</a>.</p>
    </section>

    <section class="more">
      <h2>Fler elbilar</h2>${others.some((c) => c.bild) ? `
      ${AI_NOTES}` : ""}
      ${carCards(others)}
      <p class="go"><a href="jamfor-elbilar.html#${c.id}">Jämför ${esc(name)} med en annan elbil →</a></p>
${harMarkessida(c.brand) ? `      <p class="go"><a href="${markesFil(c.brand)}">${c.brand}: förbrukning och räckvidd för alla versioner →</a></p>
` : ""}      <p class="go"><a href="bilar.html">Jämför laddkostnad för fler elbilar →</a></p>
    </section>

    <section class="more prose">
      <h2>Vanliga frågor</h2>
      ${faq.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n      ")}
      <p class="hint">Batteristorlek och förbrukning är ungefärliga och varierar mellan årsmodeller, versioner, körsätt och väder.</p>
    </section>
  </main>`
  }));
}

// De sex märkena med flest nyregistrerade elbilar i Sverige 2025, i ordning (Mobility Swedens siffror via
// Börskollen och auto motor & sport). Se över i januari när siffrorna för 2026 är klara, och ändra då året i texten under listan.

written.push(page({
  file: "bilar.html",
  title: `Jämför laddkostnad för ${CARS.length} elbilar | ${NAME}`,
  description: `Jämför laddkostnad och pris per mil för ${CARS.length} elbilar vid ${EXPRIS_TXT}/kWh. Välj modell för att se laddtid och kostnad från 20 till 80 % med dagens elpris.`,
  active: "",
  body: `  <main class="wrap">
    <section class="intro">
      <h1>Vad kostar det att ladda olika elbilar?</h1>
      <p>Ungefärlig laddkostnad från 20 till 80 procent och kostnad per mil vid ett totalt elpris på ${EXPRIS_TXT} per kWh, inklusive laddförluster. Tryck på ett märke och välj din bil för att räkna med dagens elpris. <a href="jamfor-elbilar.html">Jämför två eller tre bilar</a>.</p>
    </section>

    <div class="field car-filter">
      <label class="label" for="car-filter">Sök bil</label>
      <input id="car-filter" type="search" placeholder="Skriv märke eller modell, t.ex. EX30" autocomplete="off" aria-describedby="car-filter-status">
      <small class="hint" id="car-filter-status" role="status" aria-live="polite"></small>
    </div>

    ${[["Populärast", TOP_BRANDS], ["Fler märken", OTHER_BRANDS]].map(([title, list]) => `<section class="brand-group">
    <h2>${title}</h2>
    <div class="brand-list card">
      ${list.map((b) => {
        const cars = iOrdning(CARS.filter((c) => c.brand === b));
        // name gör att bara ett märke är öppet i taget även utan JavaScript.
        return `<details class="brand" name="marke" id="marke-${brandSlug(b)}">
        <summary><h3>${b}</h3><small class="brand-count">${cars.length} ${cars.length === 1 ? "bil" : "bilar"}</small></summary>${cars.some((c) => c.bild) ? `
        ${AI_NOTES}` : ""}
        <ul>
          ${cars.map((c) => `<li data-id="${c.id}"${c.andra ? ` data-looks="${esc(JSON.stringify(c.andra.map(([when, bild, text = when]) => [...lookYears(when), bild, "modellen " + text.toLowerCase()])))}"` : ""}><a href="${carFile(c)}">${carImg(c, true, `class="car-thumb" style="view-transition-name:bil-${c.id}" alt="" loading="lazy"`) || (cars.some((x) => x.bild) ? '<span class="car-thumb" aria-hidden="true"></span>' : "")}<span class="brand-car"><span class="brand-model"><span class="visually-hidden">${b} </span>${carSandbox.window.voltladdOppet(c.model).replace(/-/g, "\u2011")}</span><small>${c.fran ? `${period(c).replace("från", "Från")}<br>` : ""}${c.drift ? `${c.drift}<br>` : ""}${c.se ? `${carSandbox.window.voltladdSe(c)}<br>` : ""}${c.bildAr ? `Bilden visar <span class="bild-ar">${esc(c.bildAr)}</span><br>` : ""}${c.kwh.toLocaleString("sv-SE")}\u00a0kWh · ${fmt((c.mil / LOSS) * EXPRIS, 2)}\u00a0kr/mil</small></span><span class="brand-cost"><strong>${fmt((c.kwh * 0.6 / LOSS) * EXPRIS)} kr</strong><small>20–80 %</small></span></a></li>`).join("\n          ")}
        </ul>${harMarkessida(b) ? `
        <p class="go marke-mer"><a href="${markesFil(b)}">${b}: förbrukning och räckvidd →</a></p>` : ""}
      </details>`;
      }).join("\n      ")}
    </div>
    </section>`).join("\n    ")}
    <p class="hint">Populärast är de sex märken som det registrerades flest nya elbilar av i Sverige 2025. Batteristorleken är den del som går att använda. I modellnamnet står ofta hela batteriet, så siffrorna kan skilja sig. Åren är ungefär när bilen gick att köpa i Europa, och ett streck efter året betyder att den fortfarande säljs. Tidiga förbokningar räknas inte, och årsmodellen kan vara en annan. De senaste bilarna står överst. Allt är ungefärligt och varierar mellan versioner. Räkna med dagens elpris i <a href="./">kalkylatorn</a>.</p>

  </main>`,
  scripts: `
  <script src="${ver("cars.js")}"></script>
  <script src="${ver("bilsok.js")}"></script>
  <script>
    // Bilens stora bild hämtas redan när fingret nuddar raden, så att den hinner fram till övergången (style.css).
    document.addEventListener("pointerdown", function (e) {
      var a = e.target.closest && e.target.closest(".brand li a"), b = a && a.querySelector(".car-thumb");
      if (b) new Image().src = b.src.replace("-liten.", ".");
    }, { passive: true });
  (function () {
    var input = document.getElementById("car-filter"), status = document.getElementById("car-filter-status");
    var brands = Array.prototype.slice.call(document.querySelectorAll(".brand")), before = null;
    var bilar = function (n) { return n + (n === 1 ? " bil" : " bilar"); };
    // Sökningen kan öppna flera märken, så här sköts "ett i taget" av koden i stället för name.
    brands.forEach(function (d) {
      d.removeAttribute("name");
      d.querySelector("summary").addEventListener("click", function (e) {
        if (before) return; // under en sökning får flera vara öppna
        e.preventDefault();
        var open = !d.open || d.classList.contains("viker"), y = d.getBoundingClientRect().top;
        // Märken längre upp stängs direkt (se nedan), det tryckta och de längre ner rör sig mjukt.
        var above = true;
        brands.forEach(function (o) {
          if (o === d) above = false;
          else if (o.open && above) o.open = false;
          else if (o.open) window.vik(o, false);
        });
        // Stängs ett märke längre upp flyttas sidan: håll kvar det tryckta märket på samma plats.
        window.scrollBy({ top: d.getBoundingClientRect().top - y, behavior: "instant" });
        window.vik(d, open);
        // Adressen minns märket, så att det är öppet när man går tillbaka från en bil.
        history.replaceState(null, "", open ? "#" + d.id : location.pathname + location.search);
      });
    });
    // Bilar som sålts med flera utseenden (data-looks: från år, till år, bild, text).
    var looks = Array.prototype.map.call(document.querySelectorAll("li[data-looks]"), function (li) {
      var a = li.querySelector("a"), img = li.querySelector("img"), ar = li.querySelector(".bild-ar");
      return { alla: JSON.parse(li.getAttribute("data-looks")), a: a, href: a.getAttribute("href"), img: img, src: img.getAttribute("src"), ar: ar, text: ar.textContent };
    });
    function fromHash() {
      var d = document.getElementById(location.hash.slice(1));
      if (!d || brands.indexOf(d) < 0) return;
      brands.forEach(function (o) { o.open = o === d; });
      d.scrollIntoView();
    }
    window.addEventListener("hashchange", fromHash);
    fromHash();
    input.addEventListener("input", function () {
      var hits = window.voltladdFindCars(input.value), show = {}, nara = hits && !hits.length ? window.voltladdNearCars(input.value) : null;
      if (nara && nara.hits.length) hits = nara.hits; else nara = null;
      var n = hits ? hits.length : 0, sok = input.value.trim();
      // Sökningen följer med i adressen, så att den går att dela och finns kvar när man går tillbaka från en bil.
      history.replaceState(null, "", location.pathname + (sok ? "?sok=" + encodeURIComponent(sok) : ""));
      (hits || []).forEach(function (c) { show[c.id] = true; });
      if (hits && !before) before = brands.filter(function (d) { return d.open; });
      brands.forEach(function (d) {
        var k = 0, all = d.querySelectorAll("li");
        all.forEach(function (li) { li.hidden = !!hits && !show[li.getAttribute("data-id")]; if (!li.hidden) k++; });
        d.hidden = !k;
        d.open = hits ? k > 0 : before ? before.indexOf(d) >= 0 : d.open;
        d.querySelector(".brand-count").textContent = bilar(k);
      });
      if (!hits) before = null;
      // Ett sökt årtal visar bilen som den såg ut då, här och på bilens sida.
      var y = (input.value.match(/\\b20(1[1-9]|2\\d)\\b/g) || []).slice(-1)[0];
      looks.forEach(function (x) {
        var l = y && x.alla.filter(function (v) { return v[0] <= +y && +y <= v[1]; })[0];
        var src = l ? "bilder/" + l[2] + "-liten.webp" : x.src;
        if (x.img.getAttribute("src") !== src) x.img.src = src;
        x.ar.textContent = l ? l[3] : x.text;
        x.a.setAttribute("href", x.href + (l ? "#" + y : ""));
      });
      status.textContent = nara ? "Ingen exakt träff. Visar " + nara.q + ", " + bilar(n) + "." : hits ? (n ? (y > new Date().getFullYear() ? (n === 1 ? "1 bil" : n + " bilar") + " som väntas " + y : bilar(n) + (y ? " som gick att köpa då" : "")) : "Ingen bil matchar – prova bara märket eller modellen, utan årtal.") : "";
      document.querySelectorAll(".brand-group").forEach(function (g) {
        g.hidden = !g.querySelector(".brand:not([hidden])");
        g.querySelector("h2").hidden = !!hits; // träffarna visas utan rubriker
      });
    });
    var delad = new URLSearchParams(location.search).get("sok");
    if (delad) { input.value = delad; input.dispatchEvent(new Event("input")); }
  })();
  </script>`
}));

// ---------- Elpris imorgon ----------

const FAQ_TOMORROW = [
  ["När kommer morgondagens elpris?",
    "Elpriserna för nästa dygn bestäms på elbörsen Nord Pool och publiceras vanligtvis strax efter kl. 13 varje dag. Sidan uppdateras automatiskt när priserna har kommit."],
  ["Varför är elpriset olika i SE1, SE2, SE3 och SE4?",
    "Sverige är indelat i fyra elområden eftersom elnätet inte kan föra över obegränsat med el från norr till söder. I norr finns mycket vattenkraft och lägre förbrukning, så priset är ofta lägre i SE1 och SE2 än i SE3 och SE4."],
  ["Är elpriset inklusive moms?",
    "Priserna visas som standard inklusive 25 procent moms, men utan nätavgift, energiskatt och elhandlarens påslag. Du kan välja att visa priserna utan moms."],
  ["Vilken timme är billigast imorgon?",
    "Det varierar från dag till dag. Ofta är elen billigast på natten och dyrast på morgonen och tidig kväll. De billigaste timmarna är markerade i grönt i tabellen."]
];

written.push(page({
  file: "elpris-imorgon.html",
  title: `Elpris imorgon i SE1–SE4 – per kvart och timme`,
  description: "Se morgondagens kvartspriser och snittpris per timme i SE1–SE4. Priserna kommer oftast strax efter kl. 13. Fram till dess visas dagens elpris.",
  active: "",
  scripts: `\n  <script src="${ver("prisgraf.js")}"></script>\n  <script src="${ver("imorgon.js")}"></script>\n  <script src="${ver("omrade.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_TOMORROW.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap">
    <section class="intro">
      <h1>Elpris imorgon</h1>
      <p>Se morgondagens kvartspriser och snittpriset per timme i ditt elområde. Priserna publiceras vanligtvis strax efter kl. 13.</p>
    </section>

    <section class="card">
      <form id="prices-form" class="settings" autocomplete="off">
        <div class="field">
          <span class="label" id="area-label">Elområde</span>
          ${areaPicker("SE3", true, "tomorrow")}
        </div>
        <label class="toggle check"><span>Visa priserna inkl. moms</span><input type="checkbox" role="switch" id="vat" name="vat" checked></label>
      </form>
    </section>

    <div id="status" class="status" role="status" aria-live="polite"></div>

    <p class="status" id="pending" hidden>Morgondagens priser är inte publicerade än – de kommer vanligtvis runt kl. 13. Så länge visas dagens priser.</p>

    <article class="card">
      <h2 id="day-title">Elpris imorgon</h2>
      <div class="stats3">
        <div><span>Lägst</span><strong id="s-min">–</strong><small id="s-min-t"></small></div>
        <div><span>Snitt</span><strong id="s-avg">–</strong><small>per kWh</small></div>
        <div><span>Högst</span><strong id="s-max">–</strong><small id="s-max-t"></small></div>
      </div>
      <p class="summary" id="compare-today"></p>
      <p class="summary best-window" id="best-window" hidden></p>
      <div class="pgraf" id="chart"></div>
    </article>

    <article class="card">
      <h2>Timme för timme</h2>
      <div class="table-scroll">
        <table class="price-table hour-table">
          <thead><tr><th>Timme</th><th>Pris/kWh</th><th><span class="visually-hidden">Stapel</span></th></tr></thead>
          <tbody id="hour-rows"></tbody>
        </table>
      </div>
      <p class="hint" id="table-note"></p>
    </article>

    ${adBox("elavtal", "Vill du betala kvartspris?", "Med ett kvartsprisavtal betalar du det faktiska priset – och kan flytta förbrukningen till billiga timmar.")}

    <section class="more">
      <h2>Ladda elbilen när det är billigast</h2>
      <p>Kalkylatorn räknar ut vilket sammanhängande laddfönster som blir billigast i natt och imorgon – och vad laddningen kostar.</p>
      <p class="cta-row"><a class="btn" href="./">Räkna ut din laddkostnad</a></p>
    </section>

    <section class="more prose">
      <h2>Vanliga frågor om morgondagens elpris</h2>
      ${FAQ_TOMORROW.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n      ")}
      <p class="hint">Elpriser från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>.</p>
    </section>
  </main>`
}));

// ---------- Bostadsrätt ----------

const FAQ_BRF = [
  ["Kan föreningen säga nej till att jag installerar en laddbox?",
    "Sedan den 29 maj 2026 har bostadsrättshavare och hyresgäster i vissa fall rätt att begära att en laddpunkt installeras på den egna parkeringsplatsen, på egen bekostnad. Platsen ska ligga i eller nära huset och vara upplåten av föreningen eller hyresvärden, inte av någon annan eller i andra hand. Föreningen får bara vägra om det finns befogad anledning. Det är föreningen som låter utföra installationen – du får inte göra den på egen hand."],
  ["Vem betalar laddningen i en bostadsrättsförening?",
    "Vanligast är att föreningen mäter hur mycket varje laddplats använder och tar betalt per kWh, ibland med en fast månadsavgift för platsen. Begär du en egen laddpunkt enligt den nya lagen betalar du själv installationen."],
  ["Kan föreningen få bidrag för laddplatser?",
    "Ja. Bostadsrättsföreningar kan söka bidraget Ladda bilen från Naturvårdsverket för laddstationer som föreningen äger och som används av de boende. Ansökan kan göras löpande. Kontrollera villkoren på Naturvårdsverkets webbplats innan ni börjar."],
  ["Får jag skattereduktion för grön teknik i bostadsrätt?",
    "Skattereduktionen kan gälla även bostadsrättshavare, om du själv beställer och betalar installationen och den hör till din bostadsrätt. Föreningen som juridisk person kan inte få skattereduktionen. Vad som gäller för en laddbox på en parkeringsplats kan vara oklart – fråga Skatteverket."],
  ["Hur mycket kostar det att ladda i föreningens garage?",
    "Det beror på vad föreningen tar betalt. Laddning hemma i föreningen är nästan alltid billigare än publik snabbladdning. Använd räknaren på den här sidan för att jämföra."]
];

written.push(page({
  file: "ladda-bostadsratt.html",
  title: `Ladda elbil i bostadsrätt – Regler, bidrag och kostnad | ${NAME}`,
  description: "Så får du laddning i din bostadsrättsförening: nya rätten att begära laddpunkt från 2026, bidraget Ladda bilen, vem som betalar och vad laddningen kostar.",
  active: "guide",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("brf.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_BRF.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Ladda elbil i bostadsrätt</h1>
    <p class="lead">Bor du i bostadsrätt kan det vara krångligare att ladda hemma än i villa – men det har blivit lättare. Här är dina möjligheter, reglerna och vad det kostar.</p>${updatedLine("ladda-bostadsratt.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#vagar">Tre vägar</a>
      <a href="#lagen">Nya rätten att ladda</a>
      <a href="#foreningen">Få med föreningen</a>
      <a href="#bidrag">Bidrag och skatt</a>
      <a href="#kostnad">Vad kostar det?</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="vagar">Tre vägar till laddning</h2>
    <ol class="steps">
      <li><strong>Föreningen bygger laddplatser</strong> i garaget eller på parkeringen. Det vanligaste och oftast billigaste sättet, särskilt med bidrag.</li>
      <li><strong>Du begär en egen laddpunkt</strong> på din parkeringsplats och betalar själv. Sedan maj 2026 har du i vissa fall rätt till det.</li>
      <li><strong>Du laddar någon annanstans</strong> – på jobbet, vid publika laddare eller hos snabbladdare. Smidigt men oftast dyrare – se <a href="snabbladdning.html">vad snabbladdning kostar</a>.</li>
    </ol>

    <h2 id="lagen">Nya rätten att begära laddpunkt</h2>
    <p>Den 29 maj 2026 trädde nya regler i kraft som ska göra det lättare att ladda hemma i flerbostadshus. I korthet:</p>
    <ul>
      <li>Har du en parkeringsplats i eller nära huset kan du som bostadsrättshavare eller hyresgäst begära att en laddpunkt installeras där.</li>
      <li>Avtalen avgör: platsen ska vara upplåten till dig av <strong>din förening eller hyresvärd</strong>. Hyr du parkeringen av någon annan, till exempel ett parkeringsbolag, kan du stå utan rätten. Har du bostaden eller platsen i andra hand gäller den inte.</li>
      <li>Hyr du platsen med ett eget avtal, till exempel en plats utomhus, kan den räknas som <strong>arrende</strong>. Då är det andra regler, men de ger en liknande rätt.</li>
      <li>Föreningen eller hyresvärden får bara säga nej om det finns <strong>befogad anledning</strong>.</li>
      <li>Det är föreningen eller hyresvärden som låter utföra installationen, men <strong>du betalar</strong> kostnaden.</li>
    </ul>
    <p>Får du nej kan du be <strong>hyresnämnden</strong> pröva saken, eller <strong>arrendenämnden</strong> om platsen är ett arrende.</p>
    <p>Reglerna är nya och det finns ännu lite praxis om vad som räknas som befogad anledning. Läs mer hos <a href="https://www.regeringen.se/pressmeddelanden/2026/03/fler-ska-kunna-ladda-bilen-hemma/" rel="noopener" target="_blank">regeringen</a> eller i lagtexten: <a href="https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/bostadsrattslag-1991614_sfs-1991-614/" rel="noopener" target="_blank">bostadsrättslagen</a> (7 kap., paragrafen om laddpunkt) och för hyra och arrende <a href="https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/jordabalk-1970994_sfs-1970-994/" rel="noopener" target="_blank">jordabalken</a> (12 kap. 27 a § för hyra, 8 kap. 20 a § för arrende).</p>

    <h2 id="foreningen">Så får du med föreningen</h2>
    <ol class="steps">
      <li><strong>Prata med styrelsen.</strong> Många föreningar har redan planer – eller grannar som också vill ladda.</li>
      <li><strong>Gör en enkät</strong> bland medlemmarna om hur många som har eller planerar att skaffa laddbar bil.</li>
      <li><strong>Lämna en motion</strong> till föreningsstämman om ni vill bygga ut laddningen gemensamt och det behövs ett beslut. En begäran om en laddpunkt på din egen plats prövas av styrelsen, så den behöver inte vänta på stämman.</li>
      <li><strong>Ta in offerter</strong> från flera leverantörer. Fråga om lastbalansering, så att föreningens huvudsäkring räcker, och hur debiteringen per laddplats ska skötas.</li>
      <li><strong>Sök bidraget Ladda bilen</strong> innan ni beställer, om föreningen ska äga laddstationerna.</li>
      <li><strong>Bygg för framtiden.</strong> Det är ofta billigare att dra kablar till fler platser direkt, även om alla laddare inte sätts upp nu.</li>
    </ol>

    <h2 id="bidrag">Bidrag och skattereduktion</h2>
    <p><strong>Ladda bilen (för föreningen):</strong> Bostadsrättsföreningar kan söka bidraget <a href="https://www.naturvardsverket.se/bidrag/ladda-bilen/" rel="noopener" target="_blank">Ladda bilen</a> från Naturvårdsverket för laddstationer som föreningen äger och som används av boende, medlemmar och besökare. Bidraget kan täcka en del av kostnaden för laddbox, elarbete och ökad kapacitet. Ansökan görs löpande. Har föreningen redan byggt går det också att söka, senast sex månader efter att laddstationerna blev klara. Det gäller boendes laddning. Har föreningen näringsverksamhet, till exempel laddplatser för en extern hyresgäst, ska ansökan normalt göras innan arbetet börjar. Läs <a href="https://www.naturvardsverket.se/amnesomraden/klimatomstallningen/ladda-bilen/ladda-bilen-for-foreningar-och-boendeorganisationer/" rel="noopener" target="_blank">villkoren för föreningar</a> först.</p>
    <p><strong>Grön teknik (för dig):</strong> Beställer och betalar du själv en laddbox som hör till din bostadsrätt kan du ha rätt till skattereduktion för grön teknik. Föreningen kan inte få skattereduktionen. Om en laddbox på en parkeringsplats räknas kan bero på omständigheterna – kontrollera med <a href="https://www.skatteverket.se/gronteknik" rel="noopener" target="_blank">Skatteverket</a> innan du beställer.</p>

    <h2 id="kostnad">Vad kostar laddningen?</h2>
    <div class="card">
      <div class="field">
        <label class="label" for="brf-car">Bil</label>
        <select id="brf-car"></select>
        ${pickBox("brf-pick", "så räknar vi ut vad laddningen kostar per månad.")}
      </div>
      <form id="brf-form" class="cmp-form brf-form" autocomplete="off">
        <div class="field">
          <label class="label" for="brf-mil">Körsträcka<span class="visually-hidden"> (mil/mån)</span></label>
          <div class="input-unit" style="--u:7"><input data-mil id="brf-mil" type="number" min="0" max="2000" step="5" value="125" inputmode="decimal"><span aria-hidden="true">mil/mån</span></div>
        </div>
        <div class="field">
          <label class="label" for="brf-price">Föreningens pris<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="brf-price" type="number" min="0" max="20" step="0.1" value="2.5" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="brf-fee">Månadsavgift<span class="visually-hidden"> (kr/mån)</span></label>
          <div class="input-unit" style="--u:6"><input id="brf-fee" type="number" min="0" max="5000" step="10" value="0" inputmode="decimal"><span aria-hidden="true">kr/mån</span></div>
        </div>
        <div class="field">
          <label class="label" for="brf-public">Publik AC-laddning<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="brf-public" type="number" min="0" max="20" step="0.1" value="5" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
      </form>
      <p class="hint" id="brf-note" data-needs-car></p>
      <ul class="cmp-rows" id="brf-rows" data-needs-car></ul>
      <p class="hint">Fyll i det pris och den eventuella månadsavgift som din förening eller laddoperatör tar. Betalar du bara en fast månadsavgift, sätt priset till 0. Publik AC-laddning är vanliga laddstolpar (Typ 2) – kontrollera priset hos din laddoperatör. Snabbladdar du, räkna på sidan <a href="snabbladdning.html">Snabbladdning</a> i stället.</p>
    </div>
    <p>Har föreningen kvartspris kan det löna sig att ladda på natten. Se <a href="./">när det är billigast idag</a>.</p>

    ${adBox("laddbox", "Jämför laddboxar och installation", "Få priser på laddbox inklusive installation från flera leverantörer.")}

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_BRF.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Informationen gäller december 2026 och är inte juridisk rådgivning. Regler och bidrag kan ändras.</p>
    <p class="cta-row"><a class="btn" href="laddbox.html">Läs guiden om laddbox</a></p>
  </main>`
}));

// ---------- Elprishistorik ----------

const HIST = fs.existsSync(path.join(ROOT, "data", "elpris.json"))
  ? JSON.parse(fs.readFileSync(path.join(ROOT, "data", "elpris.json"), "utf8")) : null;
if (HIST) {
  const MON = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const AR = Object.keys(AREAS);
  const isoAt = (i) => { const [y, m, d] = HIST.start.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10); };
  // Snitt per månad och år inkl. moms (öre/kWh), dygnen vägs lika.
  const agg = (keyLen) => {
    const out = {};
    for (const a of AR) HIST[a].forEach((v, i) => {
      if (v == null) return;
      const k = isoAt(i).slice(0, keyLen);
      const o = (out[k] = out[k] || {}); const c = (o[a] = o[a] || { s: 0, n: 0 }); c.s += v * 1.25; c.n++;
    });
    return Object.keys(out).sort().reverse().map((k) => ({ k, v: Object.fromEntries(AR.map((a) => [a, out[k][a] ? out[k][a].s / out[k][a].n : null])) }));
  };
  const months = agg(7), years = agg(4);
  const today = HIST.end; // senaste dag med data (ofta imorgon)
  const nowIso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
  const curMonth = nowIso.slice(0, 7) < today.slice(0, 7) ? nowIso.slice(0, 7) : today.slice(0, 7);
  const monthName = (k) => `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`;
  const o = (v) => (v == null ? "–" : `${Math.round(v)}`);
  const row = (label, v) => `<tr><td>${label}</td>${AR.map((a) => `<td data-a="${a}">${o(v[a])}</td>`).join("")}</tr>`;
  const head = `<thead><tr><th scope="col">Period</th>${AR.map((a) => `<th scope="col" data-a="${a}">${a}</th>`).join("")}</tr></thead>`;
  const full = months.filter((m) => m.k < curMonth);
  const last = full[0], prevYear = months.find((m) => m.k === `${Number(last.k.slice(0, 4)) - 1}${last.k.slice(4)}`);
  const peak = full.reduce((b, m) => (m.v.SE3 > b.v.SE3 ? m : b), full[0]);
  const low = full.reduce((b, m) => (m.v.SE3 < b.v.SE3 ? m : b), full[0]);
  const y2022 = years.find((y) => y.k === "2022");
  const lastYear = years.find((y) => y.k === String(Number(curMonth.slice(0, 4)) - 1));
  const [ty, tm, td] = today.split("-").map(Number);
  const todayTxt = `${td} ${MONTHS[tm - 1]} ${ty}`;

  const FAQ_HIST = [
    [`Vad var elpriset i ${monthName(last.k)}?`,
      `Snittpriset i ${monthName(last.k)} var ${o(last.v.SE1)} öre/kWh i SE1, ${o(last.v.SE2)} öre i SE2, ${o(last.v.SE3)} öre i SE3 och ${o(last.v.SE4)} öre i SE4, inklusive moms men utan nätavgift, energiskatt och elhandlarens påslag.` +
      (prevYear ? ` Samma månad året innan var snittpriset i SE3 ${o(prevYear.v.SE3)} öre/kWh.` : "")],
    ["Vad var elpriset 2022?",
      `2022 var ett år med mycket höga elpriser i södra Sverige på grund av energikrisen i Europa. Årets snittpris var ungefär ${o(y2022.v.SE1)} öre/kWh i SE1, ${o(y2022.v.SE2)} öre i SE2, ${o(y2022.v.SE3)} öre i SE3 och ${o(y2022.v.SE4)} öre i SE4, inklusive moms.`],
    ["När var elpriset som högst?",
      `Sedan 2022 var månadssnittet i SE3 högst i ${monthName(peak.k)}, ungefär ${o(peak.v.SE3)} öre/kWh inklusive moms. Lägst var det i ${monthName(low.k)}, ungefär ${o(low.v.SE3)} öre/kWh.`],
    ["Varför är elpriset olika i SE1, SE2, SE3 och SE4?",
      "Det mesta av elen produceras i norra Sverige, med vattenkraft och vindkraft, medan mest el används i söder. Överföringen mellan områdena är begränsad, och södra Sverige påverkas mer av elpriserna i Danmark, Tyskland och Baltikum. Därför är priset oftast lägst i SE1 och högst i SE4."],
    ["Är elpriset högre på vintern?",
      "Oftast, eftersom elanvändningen är större när det är kallt och mörkt. Men det varierar mellan åren: blåsiga och regniga perioder kan ge låga priser även på vintern, och torra somrar kan ge höga priser."]
  ];

  written.push(page({
    file: "elpris-historik.html",
    title: "Historiska elpriser i SE1–SE4 per dag, månad och år",
    description: `Elprisets historik för SE1, SE2, SE3 och SE4: snittpris per dag, månad och år sedan 2022. ${monthName(last.k)[0].toUpperCase() + monthName(last.k).slice(1)}: ${o(last.v.SE3)} öre/kWh i SE3. Uppdateras varje dag.`,
    active: "",
    scripts: `\n  <script src="${ver("elhistorik.js")}"></script>\n  <script src="${ver("omrade.js")}"></script>`,
    jsonld: {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ_HIST.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
    },
    body: `  <main class="wrap prose" data-start="${HIST.start}">
    <h1>Elprishistorik</h1>
    <p class="lead">Snittpriset på el per dag, månad och år i SE1–SE4 sedan 2022. Se hur elpriset har förändrats och hur det här året står sig mot tidigare år.</p>
    <p class="updated">Uppdateras varje dag · priser till och med <time datetime="${today}" id="hist-end">${todayTxt}</time></p>

    <nav class="toc" aria-label="Innehåll">
      <a href="#dagar">Senaste 30 dagarna</a>
      <a href="#manader">Per månad</a>
      <a href="#ar">Per år</a>
      <a href="#varfor">Därför varierar priset</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <section class="card">
      <form id="hist-form" class="settings" autocomplete="off">
        <div class="field">
          <span class="label" id="area-label">Elområde</span>
          ${areaPicker("SE3", true)}
        </div>
        <label class="toggle check"><span>Visa graferna och tabellerna inkl. moms</span><input type="checkbox" role="switch" id="vat" name="vat" checked></label>
      </form>
    </section>

    <article class="card" id="dagar">
      <h2 id="days-title">Senaste 30 dagarna – SE3</h2>
      <div class="stats3">
        <div><span>Snitt</span><strong id="d-avg">–</strong><small>per kWh</small></div>
        <div><span>Lägst</span><strong id="d-min">–</strong><small id="d-min-t"></small></div>
        <div><span>Högst</span><strong id="d-max">–</strong><small id="d-max-t"></small></div>
      </div>
      <p class="summary" id="month-summary"></p>
      <div class="pgraf" id="days-chart"></div>
      <p class="hint" id="days-note">Dygnets snittpris i öre/kWh, utan nätavgift, energiskatt och elhandlarens påslag.</p>
      <details class="calc-info">
        <summary>Visa priset dag för dag</summary>
        <p class="hint" id="days-unit"></p>
        <div class="table-scroll">
          <table class="price-table hist-table" id="days-table">
            ${head.replace("Period", "Dag")}
            <tbody></tbody>
          </table>
        </div>
      </details>
    </article>

    <article class="card">
      <h2 id="months-title">Snittpris per månad – SE3</h2>
      <div class="pgraf" id="months-chart"></div>
      <p class="hint">De senaste 24 månaderna. Innevarande månad räknas hittills.</p>
    </article>

    <h2 id="manader">Snittpris per månad, alla elområden</h2>
    <p class="hint" id="table-unit">Öre/kWh inkl. moms, utan nätavgift, energiskatt och påslag.</p>
    <div class="table-scroll">
      <table class="price-table hist-table" id="months-table">
        ${head}
        <tbody>
          ${months.slice(0, 24).map((m) => row(monthName(m.k) + (m.k >= curMonth ? ' <span class="sofar">(hittills)</span>' : ""), m.v)).join("\n          ")}
        </tbody>
      </table>
    </div>
    <details class="faq">
      <summary>Visa alla månader sedan 2022</summary>
      <div class="table-scroll">
        <table class="price-table hist-table" id="months-all">
          ${head}
          <tbody>
            ${months.slice(24).map((m) => row(monthName(m.k), m.v)).join("\n            ")}
          </tbody>
        </table>
      </div>
    </details>

    <h2 id="ar">Snittpris per år</h2>
    <div class="table-scroll">
      <table class="price-table hist-table" id="years-table">
        ${head}
        <tbody>
          ${years.map((y) => row(y.k + (y.k >= curMonth.slice(0, 4) ? ' <span class="sofar">(hittills)</span>' : ""), y.v)).join("\n          ")}
        </tbody>
      </table>
    </div>
    ${lastYear ? `<p>Under ${lastYear.k} var snittpriset i SE3 ungefär ${o(lastYear.v.SE3)} öre/kWh inklusive moms, jämfört med ${o(y2022.v.SE3)} öre under krisåret 2022.</p>` : ""}

    ${ad("Betala rätt pris för elen", "Med kvartspris följer du elpriset och kan ladda när det är billigast. Jämför elavtal.")}

    <h2 id="varfor">Därför varierar elpriset</h2>
    <ul>
      <li><strong>Väder:</strong> mycket vind och vatten i magasinen ger billig el, medan kalla, vindstilla perioder ger dyr el.</li>
      <li><strong>Årstid:</strong> elanvändningen är störst på vintern, och priserna är ofta högre då.</li>
      <li><strong>Elområde:</strong> norra Sverige har mest produktion och oftast lägst pris. Södra Sverige påverkas mer av priserna i Europa.</li>
      <li><strong>Omvärlden:</strong> gaspriser och kärnkraft i Europa påverkar – som under energikrisen 2022.</li>
    </ul>
    <p>För dig som laddar elbil är det ofta större skillnad mellan timmarna under ett och samma dygn än mellan månaderna. <a href="./">Se när det är billigast att ladda idag</a> eller <a href="elpris-imorgon.html">elpriset imorgon</a>.</p>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_HIST.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Snittpriserna är beräknade från spotpriserna hos <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>. De hämtas därifrån för hela perioden, från den 1 januari 2022, i kronor utan moms. Dygnets snitt är medelvärdet av dygnets priser i svensk tid: per timme till och med september 2025, därefter per kvart. Med moms läggs 25 procent på. Varje dygn räknas lika i månads- och årssnittet. Det du betalar beror på ditt elavtal, nätavgift och energiskatt.</p>
  </main>`
  }));
}

// Bilsidorna: vad 20–80 % kostar idag och när det är billigast. Fylls i av bilPris i app.js. Resten finns i kalkylatorn.
function carPrice(c) {
  const areas = [["SE1", "Luleå"], ["SE2", "Sundsvall"], ["SE3", "Stockholm"], ["SE4", "Malmö"]];
  return `<section class="card car-price" id="car-price" aria-labelledby="best-title">
      <h2 id="best-title">Ladda från 20 till 80 %</h2>
      <div class="cp-area" id="cp-area" hidden>
        <p id="cp-area-label">Var laddar du? Välj elområde.</p>
        <div class="segmented" role="radiogroup" aria-labelledby="cp-area-label">
          ${areas.map(([a, t]) => `<label><input type="radio" name="cp-area" value="${a}"><span>${a}<small>${t}</small></span></label>`).join("\n          ")}
        </div>
      </div>
      <div id="cp-result">
        <p class="big" id="cost-best">–</p>
        <p class="per-mil" id="best-mil">\u00a0</p>
        <p class="best-time" id="best-time">\u00a0</p>
        <p class="sub" id="cost-best-sub">\u00a0</p>
      </div>
      <a class="btn cp-go" href="./#bil=${c.id}&amp;fran=20&amp;till=80">Räkna i kalkylatorn</a>
      <p class="hint" id="cp-basis"></p>
    </section>`;
}
// Bilens tre siffror. Startsidan fyller i dem med app.js (c = null), bilsidorna har värdena från början.
function carSpecs(c) {
  const v = (n, u) => c ? `${n} <i>${u}</i>` : "";
  const mil = c && c.mil.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  return `<dl class="car-specs">
          <div><dt>Räckvidd</dt><dd id="car-facts-range">${c ? v(fmt(c.kwh / c.mil), "mil") : ""}</dd></div>
          <div><dt>Batteri</dt><dd id="car-facts-kwh">${c ? v(c.kwh.toLocaleString("sv-SE"), "kWh") : ""}</dd></div>
          <div><dt>Förbrukning</dt><dd id="car-facts-mil">${v(mil, "kWh/mil")}</dd></div>
        </dl>
        <p class="car-specs-note"><span id="car-facts-mil-note">${c ? "Cirkavärden vid blandad körning." : ""}</span> <span id="car-facts-range-soc"${c ? "" : " hidden"}>${c ? `${fmt(c.kwh * 0.8 / c.mil)}\u00a0mil vid\u00a080\u00a0%, ${fmt(c.kwh * 0.6 / c.mil)}\u00a0mil från\u00a080\u00a0% till\u00a020\u00a0%.` : ""}</span> <a id="car-facts-range-note" href="elbil-vinter.html">Kortare vintertid</a></p>`;
}

// Tecknad bil som visas innan någon bil är vald. Samma vinkel, storlek och plats som bilbilderna i bilder/
// (snett framifrån, fronten åt höger, 600 × 250), så att den riktiga bilen tar över på samma ställe.
function CAR_OUTLINE(id) {
  const lines = [
    // Kaross med hjulhus
    "M134 382C108 372 96 358 93 334L89 284C88 248 95 212 103 180C107 163 117 152 138 146C205 100 300 44 440 38C560 32 680 36 745 66C800 92 846 128 882 163C962 172 1040 200 1078 236C1097 256 1104 292 1105 332C1107 362 1106 382 1092 392C1060 402 960 407 900 409L797 414C801 306 768 240 697 240C632 240 604 306 607 407L273 383C276 300 248 242 197 242C148 242 128 304 134 382Z",
    // Sidorutor, vindruta och stolpe
    "M196 118C262 78 330 60 405 56C478 53 514 62 534 88L596 178L258 152C228 149 206 136 196 118Z",
    "M401 57L394 162",
    "M556 58C626 92 640 130 660 168C730 158 810 158 882 163",
    // Dörr, strålkastare och nedre luftintag
    "M394 163C386 236 387 310 393 391",
    "M778 244C830 270 920 274 1000 269C1046 266 1074 260 1088 249",
    "M918 404C930 374 950 364 1000 363L1105 358",
    // Bortre framhjulet
    "M932 411C944 438 966 447 1000 446C1032 445 1052 428 1060 403"
  ];
  const wheel = (x, y, rx, ry) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"/><ellipse cx="${x - 9}" cy="${y - 2}" rx="${Math.round(rx * .6)}" ry="${Math.round(ry * .68)}"/>`;
  return `<svg class="car-outline"${id ? ` id="${id}"` : ""} viewBox="0 0 1200 500" aria-hidden="true" focusable="false">` +
    lines.map((d) => `<path d="${d}"/>`).join("") + wheel(204, 356, 69, 90) + wheel(703, 374, 82, 97) + "</svg>";
}
// Ruta som ber besökaren välja bil (räknarna på guidesidorna).
function pickBox(id, text) {
  return `<div class="pick-box" id="${id}" hidden>
        ${CAR_OUTLINE("")}
        <p><strong>Välj din bil</strong> ${text}</p>
      </div>`;
}

// ---------- Vad kostar det att ladda en elbil? ----------
// Huvudsidan för frågan. Räknar på årets snittpris (ARET) och samma avgifter som kalkylatorn.

const AVG = (a) => (a === "SE1" ? 68 : 80);
const LK = (() => {
  const F = "vad-kostar-det-att-ladda-elbil.html", MIL = 1.8 / LOSS, arsmil = 1500; // 1,8 kWh/mil är ett vanligt värde
  const pris = (a) => (ARET[a].snitt + AVG(a)) / 100, tio = (v) => fmt(Math.round(v / 10) * 10), hundra = (v) => fmt(Math.round(v / 100) * 100);
  const V = carSandbox.window.VOLTLADD_WINTER, kall = V.cold.use * LOSS / V.cold.loss;
  const bilar = POPULAR.filter((c) => !c.till && !c.prel).slice(0, 12).sort((a, b) => a.mil - b.mil || a.kwh - b.kwh);
  const faq = [
    ["Vad kostar det att ladda en elbil hemma?", `Ungefär ${tio(40 * EXPRIS)} kronor för en vanlig laddning på 40 kWh, om elen kostar ${EXPRIS_TXT} per kWh med nätavgift, energiskatt och moms. Det räcker till ungefär ${fmt(40 / MIL)} mil.`],
    ["Vad kostar en elbil per mil?", `Ungefär ${fmt(MIL * EXPRIS)} kronor per mil hemma, för en bil som drar 1,8 kWh per mil. Då är cirka 10 procent laddförluster inräknade. En snål bil kostar runt 3 kronor och en stor suv 5 kronor eller mer.`],
    ["Vad kostar det att ladda en elbil per månad?", `Kör du 1 500 mil om året kostar laddningen ungefär ${hundra(arsmil * MIL * EXPRIS / 12)} kronor i månaden hemma. På vintern blir det mer och på sommaren mindre.`],
    ["Kan man ladda elbilen i ett vanligt uttag?", `Det går, men det tar lång tid och laddförlusterna blir större. Elsäkerhetsverket avråder från att ladda regelbundet i ett vanligt uttag, eftersom det inte är byggt för hög belastning i många timmar.`]
  ];
  return page({
    file: F,
    title: "Vad kostar det att ladda en elbil? Per mil, månad och år",
    description: `En vanlig laddning hemma kostar ungefär ${tio(40 * EXPRIS)} kr och en mil ungefär ${fmt(MIL * EXPRIS)} kr. Se kostnaden per månad och år, i ditt elområde och för olika elbilar.`,
    active: "",
    jsonld: { "@context": "https://schema.org", ...faqLd(faq) },
    body: `  <main class="wrap prose">
    <h1>Vad kostar det att ladda en elbil?</h1>
    <p class="lead">Hemma kostar en vanlig laddning ungefär ${tio(40 * EXPRIS)}\u00a0kr och en mil ungefär ${fmt(MIL * EXPRIS)}\u00a0kr. På en snabbladdare betalar du ofta två till fyra gånger så mycket.</p>${updatedLine(F)}

    <dl class="card lk-svar">
      <div><dt>En laddning<small>40 kWh från elnätet</small></dt><dd>${tio(40 * EXPRIS)}\u00a0kr</dd></div>
      <div><dt>En mil<small>med laddförluster</small></dt><dd>${fmt(MIL * EXPRIS)}\u00a0kr</dd></div>
      <div><dt>En månad<small>125 mil</small></dt><dd>${hundra(arsmil * MIL * EXPRIS / 12)}\u00a0kr</dd></div>
      <div><dt>Ett år<small>1 500 mil</small></dt><dd>${hundra(arsmil * MIL * EXPRIS)}\u00a0kr</dd></div>
    </dl>
    <p class="hint">Räknat på ${EXPRIS_TXT} per kWh med nätavgift, energiskatt och moms, och en bil som drar 1,8 kWh per mil.</p>
    <p class="cta-row"><a class="btn" href="./">Räkna på din bil med dagens elpris</a></p>

    <h2 id="omrade">Vad kostar det där du bor?</h2>
    <p>Sverige har fyra elområden med olika elpris. Så här mycket kostade det med snittpriset 2026:</p>
    <div class="table-scroll card">
      <table class="price-table dg-omr">
        <thead><tr><th scope="col">Elområde</th><th scope="col">Per kWh</th><th scope="col">40 kWh</th><th scope="col">Per mil</th></tr></thead>
        <tbody>
          ${Object.keys(AREAS).map((a) => `<tr><td><a href="elpris-${a.toLowerCase()}.html">${a} ${AREAS[a].city}</a></td><td>${fmt(pris(a), 2)}\u00a0kr</td><td>${fmt(40 * pris(a))}\u00a0kr</td><td>${fmt(MIL * pris(a), 2)}\u00a0kr</td></tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>I priset ingår 80 öre per kWh för nätavgift, energiskatt och påslag (68 öre i SE1). Har du ett elavtal som följer elpriset kan samma laddning variera mycket från dag till dag. I Stockholm kostade 40 kWh ${arKr(ARET.SE3.lag, "SE3")} den billigaste dagen 2026 och ${arKr(ARET.SE3.hog, "SE3")} den dyraste. <a href="elbilsaret-2026.html">Se hur året blev för din bil →</a></p>

    <h2 id="bilar">Vad kostar olika elbilar att ladda?</h2>
    <p>Förbrukningen avgör vad milen kostar. Ett stort batteri gör en full laddning dyrare, men du kommer också längre på den.</p>
    <div class="table-scroll card">
      <table class="price-table lk-bilar">
        <thead><tr><th scope="col">Bil</th><th scope="col">20–80\u00a0%</th><th scope="col">Per mil</th><th scope="col">1 500 mil</th></tr></thead>
        <tbody>
          ${bilar.map((c) => `<tr><td><a href="${carFile(c)}">${carName(c, true)}</a></td><td>${fmt(c.kwh * 0.6 / LOSS * EXPRIS)}\u00a0kr</td><td>${fmt(c.mil / LOSS * EXPRIS, 2)}\u00a0kr</td><td>${tio(c.mil / LOSS * EXPRIS * arsmil)}\u00a0kr</td></tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>Alla räknade på ${EXPRIS_TXT} per kWh. <a href="bilar.html">Hitta din bil bland ${CARS.length} elbilar →</a></p>

    <h2 id="korstracka">Vad kostar laddningen per månad och år?</h2>
    <div class="table-scroll card">
      <table class="price-table lk-bilar">
        <thead><tr><th scope="col">Körsträcka om året</th><th scope="col">Per månad</th><th scope="col">Per år</th></tr></thead>
        <tbody>
          ${[1000, 1500, 2000, 3000].map((m) => `<tr><td>${fmt(m)} mil</td><td>${tio(m * MIL * EXPRIS / 12)}\u00a0kr</td><td>${hundra(m * MIL * EXPRIS)}\u00a0kr</td></tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>Undrar du vad en bensinbil hade kostat? <a href="elbil-eller-bensinbil.html">Jämför elbil och bensinbil →</a></p>

    <h2 id="snabbladdare">Hemma eller på snabbladdare?</h2>
    <div class="table-scroll card">
      <table class="price-table lk-bilar">
        <thead><tr><th scope="col">Så laddar du</th><th scope="col">Per kWh</th><th scope="col">40 kWh</th></tr></thead>
        <tbody>
          <tr><td>Hemma</td><td>1,50–2,50\u00a0kr</td><td>60–100\u00a0kr</td></tr>
          <tr><td>Snabbladdare med abonnemang</td><td>3,40–4,50\u00a0kr</td><td>136–180\u00a0kr</td></tr>
          <tr><td>Snabbladdare utan abonnemang</td><td>5–7,50\u00a0kr</td><td>200–300\u00a0kr</td></tr>
        </tbody>
      </table>
    </div>
    <p>Priserna på snabbladdare gäller december 2026 och skiljer sig mellan operatörer. <a href="snabbladdning.html">Läs mer och räkna på snabbladdning →</a></p>

    <h2 id="rakna">Så räknar du själv</h2>
    <p>Ta batteriets storlek gånger så många procent du laddar, dela med 0,9 för laddförlusterna och multiplicera med ditt pris per kWh.</p>
    <p class="card lk-ex"><b>Exempel:</b> 65 kWh × 60 % = 39 kWh. 39\u00a0÷\u00a00,9 = 43,3 kWh. 43,3 × ${EXPRIS_TXT} = ${fmt(65 * 0.6 / LOSS * EXPRIS)}\u00a0kr.</p>
    <p>Ditt eget pris hittar du på fakturan. Lägg ihop elpriset, påslaget, nätets överföringsavgift och energiskatten, allt med moms. Fasta månadsavgifter ska inte vara med, för dem betalar du oavsett om du laddar.</p>

    <h2 id="laddforluster">Laddförluster: el som aldrig når batteriet</h2>
    <p>När bilen laddar blir en del av elen värme, och bilens elektronik drar ström hela tiden. Du betalar alltså för mer el än den som hamnar i batteriet. Vi räknar med 10 procent.</p>
    <p>Hur mycket som försvinner beror mest på hur snabbt du laddar. Den tyska motororganisationen ADAC har mätt att <a href="https://presse.adac.de/meldungen/adac-ev/technik/ladeverluste-bei-e-autos.html" rel="noopener" target="_blank">6–10 procent försvinner med laddbox och 13–24 procent i ett vanligt uttag</a>. I uttaget tar laddningen ungefär fyra gånger så lång tid, och så länge är bilens elektronik igång. I ett nyare ADAC-test med fem bilar <a href="https://www.vibilagare.se/nyheter/storre-laddforluster-elbilar-med-langsammare-laddning" rel="noopener" target="_blank">försvann över 24 procent för den sämsta bilen i uttaget</a>, enligt Vi Bilägare.</p>
    <p>För 1 500 mil om året skiljer det ungefär ${hundra(arsmil * 1.8 * EXPRIS * (1 / 0.8 - 1 / 0.92))} kr mellan 8 och 20 procents förlust. <a href="laddbox.html">Så väljer du laddbox →</a></p>

    <h2 id="vinter">Vad kostar det på vintern?</h2>
    <p>Vid −10 °C kostar milen ungefär ${fmt((kall - 1) * 100)} procent mer än årssnittet för en bil med värmepump. Bilen drar mer, och laddförlusterna ökar när batteriet är kallt. Dessutom är elen ofta dyrare. <a href="elbil-vinter.html">Räkna på vintern för din bil →</a></p>

    <h2 id="billigare">Så blir det billigare</h2>
    <ul>
      <li><strong>Ladda när elen är billig.</strong> Det kräver ett elavtal som följer elpriset. <a href="nar-ar-elen-billigast.html">Se när elen brukar vara billigast</a>.</li>
      <li><strong>Ladda hemma.</strong> Spara snabbladdarna till långresorna.</li>
      <li><strong>Använd laddbox i stället för vägguttag.</strong> Det är säkrare och mindre el går förlorad.</li>
      <li><strong>Håll koll på effektavgiften</strong> om ditt nätbolag har en. <a href="effektavgift.html">Så fungerar den</a>.</li>
    </ul>

    <h2 id="fragor">Vanliga frågor</h2>
    ${faq.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}
    <p class="hint">Elpriserna kommer från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>. Förbrukning och batteri är ungefärliga värden. <a href="om.html">Så räknar vi</a>.</p>
  </main>`
  });
})();
written.push(LK);

// ---------- När är elen billigast? ----------
// Snittet i SE3 på helger och vardagar under samma år som DYGN.
const HELG = (() => {
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, "data/elpris.json"), "utf8")), t0 = Date.parse(d.start + "T00:00:00Z"), v = { helg: [], vardag: [] };
  d.SE3.forEach((x, i) => { const t = new Date(t0 + i * 864e5); if (typeof x === "number" && t.getUTCFullYear() === 2026) v[t.getUTCDay() % 6 ? "vardag" : "helg"].push(x * 1.25); });
  const snitt = (l) => l.reduce((a, b) => a + b, 0) / l.length;
  return { helg: snitt(v.helg), vardag: snitt(v.vardag) };
})();
// Snittpris per timme under ett helt år, från scripts/dygn.js. Byt år här när nästa års fil finns.

const DYGN = JSON.parse(fs.readFileSync(path.join(ROOT, "data/dygn-2026.json"), "utf8"));
written.push((() => {
  const F = "nar-ar-elen-billigast.html", A = Object.keys(AREAS), Y = DYGN.ar;
  const min = (l) => l.indexOf(Math.min(...l)), max = (l) => l.indexOf(Math.max(...l));
  const kl = (t) => `${String(t).padStart(2, "0")}–${String((t + 1) % 24).padStart(2, "0")}`, ore = (v) => `${fmt(v)}\u00a0öre`;
  const kr40 = (v, a) => 40 * (v + AVG(a)) / 100;
  const graf = (l, namn, tak) => `<div class="card dg"><h3>${namn}</h3>
      <p>Billigast kl. ${kl(min(l))}, ${ore(l[min(l)])}. Dyrast kl. ${kl(max(l))}, ${ore(l[max(l)])}.</p>
      <div class="dg-graf" aria-hidden="true">${l.map((v, t) => `<i${t === min(l) ? ' class="lag"' : t === max(l) ? ' class="hog"' : ""} style="height:${fmt(v / tak * 100, 1).replace(",", ".")}%"></i>`).join("")}</div>
      <div class="dg-tid" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>`;
  const tak = Math.max(...DYGN.SE3.sommar, ...DYGN.SE3.vinter), s3 = DYGN.SE3, s4 = DYGN.SE4;
  const faq = [
    ["Vilken tid på dygnet är elen billigast?", `I snitt under ${Y} var elen i Stockholm (SE3) billigast klockan ${kl(min(s3.timmar))} och dyrast klockan ${kl(max(s3.timmar))}. Under sommarhalvåret var den billigast mitt på dagen, klockan ${kl(min(s3.sommar))}.`],
    ["Är elen billigare på natten?", `Oftast på vintern, ja. Under sommarhalvåret var elen i södra Sverige däremot billigare mitt på dagen än på natten, eftersom solceller då ger mycket el.`],
    ["Är elen billigare på helgen?", `Ofta, eftersom industrier och kontor använder mindre el. I Stockholm (SE3) kostade elen i snitt ${fmt(HELG.helg)} öre per kWh på helger ${Y} och ${fmt(HELG.vardag)} öre på vardagar. Vädret kan ändå påverka mer än veckodagen, så titta alltid på dagens priser.`],
    ["Spelar tiden någon roll om jag har fast elpris?", "Nej, inte för själva elpriset. Med fast pris betalar du lika mycket hela dygnet, och med rörligt månadspris betalar du månadens snitt. Nätavgiften kan ändå vara lägre på vissa tider hos en del nätbolag."]
  ];
  return page({
    file: F,
    title: "När är elen billigast på dygnet? Timme för timme",
    description: `Elen var i snitt billigast kl. ${kl(min(s3.timmar))} och dyrast kl. ${kl(max(s3.timmar))} i Stockholm ${Y}. På sommaren är det annorlunda. Se alla timmar i SE1, SE2, SE3 och SE4.`,
    active: "",
    jsonld: { "@context": "https://schema.org", ...faqLd(faq) },
    body: `  <main class="wrap prose">
    <h1>När är elen billigast?</h1>
    <p class="lead">På vintern är elen oftast billigast mitt i natten. På sommaren är den i södra Sverige billigast mitt på dagen, när solen ger mycket el. Dyrast är den oftast på morgonen och tidig kväll.</p>${updatedLine(F)}
    <p class="cta-row"><a class="btn" href="./">Se billigaste tiden idag</a></p>

    <h2 id="dygnet">Så såg dygnet ut ${Y}</h2>
    <p>Snittpris för varje timme i Stockholm (SE3), med moms men utan avgifter. Vi har räknat på alla ${s3.dagar} dagar.</p>
    <div class="dg-par">
      ${graf(s3.vinter, "Vinterhalvåret, oktober–mars", tak)}
      ${graf(s3.sommar, "Sommarhalvåret, april–september", tak)}
    </div>
    <p>Under sommarhalvåret var priset klockan ${kl(min(s3.sommar))} bara ${ore(s3.sommar[min(s3.sommar)])}, mot ${ore(s3.sommar[3])} klockan 03–04. Har du bilen hemma på dagen kan det alltså löna sig att ladda då i stället för på natten.</p>

    <h2 id="omraden">Billigaste och dyraste timmen i ditt elområde</h2>
    <div class="table-scroll card">
      <table class="price-table dg-omr">
        <thead><tr><th scope="col">Elområde</th><th scope="col">Vinter</th><th scope="col">Sommar</th><th scope="col">Dyrast</th></tr></thead>
        <tbody>
          ${A.map((a) => { const d = DYGN[a]; return `<tr><td><a href="elpris-${a.toLowerCase()}.html">${a} ${AREAS[a].city}</a></td><td>${kl(min(d.vinter))}<small>${ore(d.vinter[min(d.vinter)])}</small></td><td>${kl(min(d.sommar))}<small>${ore(d.sommar[min(d.sommar)])}</small></td><td>${kl(max(d.timmar))}<small>${ore(d.timmar[max(d.timmar)])}</small></td></tr>`; }).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p class="hint">Vinter och sommar visar halvårets billigaste timme. Dyrast gäller hela året.</p>

    <h2 id="elbil">Vad betyder det för elbilen?</h2>
    <p>Så mycket kostade 40 kWh i snitt ${Y}, laddat under fyra timmar i sträck och med avgifter:</p>
    <div class="table-scroll card">
      <table class="price-table dg-omr">
        <thead><tr><th scope="col">Elområde</th><th scope="col">Från kl.\u00a017</th><th scope="col">Från kl.\u00a000</th><th scope="col">Billigast</th></tr></thead>
        <tbody>
          ${A.map((a) => `<tr><td>${a} ${AREAS[a].city}</td><td>${fmt(kr40(DYGN[a].kl17, a))}\u00a0kr</td><td>${fmt(kr40(DYGN[a].natt, a))}\u00a0kr</td><td>${fmt(kr40(DYGN[a].bast, a))}\u00a0kr</td></tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>Billigast är dygnets fyra billigaste timmar i sträck, valda på nytt varje dag. I Stockholm skilde det i snitt ${fmt(Math.round(kr40(s3.kl17, "SE3")) - Math.round(kr40(s3.bast, "SE3")))} kr per laddning mot att börja ladda klockan 17, och i Malmö ${fmt(Math.round(kr40(s4.kl17, "SE4")) - Math.round(kr40(s4.bast, "SE4")))} kr.</p>
    <p><a href="vad-kostar-det-att-ladda-elbil.html">Se vad det kostar att ladda en elbil →</a></p>

    <h2 id="varfor">Varför varierar priset?</h2>
    <p>Priset sätts för varje kvart och följer hur mycket el som används och produceras. På morgonen och tidig kväll lagar många mat och duschar samtidigt, och då stiger det. På natten används lite el. Solceller ger mest mitt på dagen under sommaren, och blåst kan göra elen billig när som helst på dygnet.</p>
    <p>Snittet säger därför inte allt om just idag. Morgondagens priser kommer oftast strax efter klockan 13. <a href="elpris-imorgon.html">Se elpriset imorgon →</a></p>
    <p>Du tjänar bara på att välja tid om ditt elavtal följer elpriset kvart för kvart. <a href="elavtal-elbil.html">Läs om olika elavtal →</a></p>

    <h2 id="alla">Alla timmar</h2>
    <details class="faq ensam"><summary>Visa snittpriset för varje timme ${Y}</summary>
    <div class="table-scroll">
      <table class="price-table">
        <thead><tr><th scope="col">Klockan</th>${A.map((a) => `<th scope="col">${a}</th>`).join("")}</tr></thead>
        <tbody>
          ${s3.timmar.map((_, t) => `<tr><td>${kl(t)}</td>${A.map((a) => `<td>${fmt(DYGN[a].timmar[t])}</td>`).join("")}</tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>Öre per kWh med moms, utan avgifter.</p></details>

    <h2 id="fragor">Vanliga frågor</h2>
    ${faq.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}
    <p class="hint">Räknat av ${NAME} på priserna från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>. Se varje dag i <a href="elpris-historik.html">elprishistoriken</a>.</p>
  </main>`
  });
})());

// ---------- Märkessidor ----------
// Modellerna som har flera versioner. Längsta träffen vinner. En modell som saknas här får en egen rubrik med sitt hela namn.
const MODELLER = `A2 e-tron|A6 Avant e-tron|A6 Sportback e-tron|e-tron GT|e-tron|Q4 Sportback e-tron|Q4 e-tron|Q6 e-tron|i3|i4|i5|i7|iX|iX1|iX2|iX3|iX4
Atto 2|Dolphin Surf|Seal|Seal U|Sealion 7|ë-C3|ë-C3 Aircross|ë-C4|ë-C5 Aircross|Born|Raval|Tavascan|500e|Grande Panda|Capri|Explorer|Mustang Mach-E|Puma Gen-E
G80 Electrified|GV60|GV70 Electrified|Inster|Ioniq 3|Ioniq 5|Ioniq 6|Ioniq Electric|Kona Electric|e-Niro|e-Soul|EV2|EV3|EV4|EV5|EV6|EV9|Soul EV|B03X|B05|B10|C10|RZ|TZ|UX 300e|6e
CLA|CLA Shooting Brake|EQC 400 4MATIC|EQS|EQS SUV|GLA|GLB|GLC|IM5|IM6|Marvel R|MG4|MG4 Urban|MG5 Electric|S5 EV|ZS EV|Aceman|Cooper|EL6|ET5|ET5 Touring|ET7|Ariya|Leaf|Micra
Astra Electric|Corsa Electric|Frontera Electric|Grandland Electric|e-2008|e-208|e-3008|e-308|e-308 SW|e-5008|2|3|Macan|Taycan|4 E-Tech|5 E-Tech|Megane E-Tech|Scenic E-Tech|Zoe
Elroq|Enyaq|Enyaq Coupé|Epiq|Peaq|#1|#3|#5|Solterra|Uncharted|Model 3|Model S|Model X|Model Y|bZ4X|C-HR+|Urban Cruiser|e-Golf|e-up!|ID.3|ID.4|ID.5|ID.7|ID.7 Tourer|ID. Buzz|ID. Cross|ID. Polo|ID. Tiguan
C40 Recharge|EC40|ES90|EX30|EX40|EX60|EX90|XC40 Recharge|G6|G9|P7|P7+|X9|7GT|7X|X`.split(/[|\n]/).sort((a, b) => b.length - a.length);
const modell = (c) => {
  const ny = { "i3 40 xDrive": "i3 (ny modell)", "i3 50 xDrive": "i3 (ny modell)", "iX3 40": "iX3 (ny modell)", "iX3 50 xDrive": "iX3 (ny modell)" }[c.model];
  if (ny) return ny;
  const n = c.model.replace(/ \([^)]*\)$/, "");
  return MODELLER.find((m) => n === m || n.startsWith(m + " ")) || n;
};
const modellId = (m) => brandSlug(m.replace("+", " plus").replace("ë", "e")).replace(/^-|-$/g, "");
const agare = (b) => (/[szx]$/i.test(b) ? b : b + "s"); // Volvos, men Lexus
const spann = (l, d, enhet) => {
  const a = fmt(Math.min(...l), d), b = fmt(Math.max(...l), d);
  return `${a === b ? a : `${a}\u2060–\u2060${b}`}\u00a0${enhet}`;
};
for (const b of [...new Set(CARS.map((c) => c.brand))].filter(harMarkessida)) {
  const cars = iOrdning(CARS.filter((c) => c.brand === b)), nya = cars.filter((c) => !c.till && !c.prel && !c.se && !/–20\d\d\)$/.test(c.model));
  const rv = (c) => c.kwh / c.mil, KALL = carSandbox.window.VOLTLADD_WINTER.cold, rvK = (c) => c.kwh / (c.mil * carSandbox.window.voltladdUse(KALL, c));
  const grupper = new Map();
  cars.forEach((c) => grupper.set(modell(c), [...(grupper.get(modell(c)) || []), c]));
  const bast = (l, f) => { const m = Math.max(...l.map(f)); return l.filter((c) => Math.abs(f(c) - m) < 1e-9); };
  const namn = (l) => l.length > 2 ? `${carName(l[0], true)} och ${l.length - 1} versioner till` : l.map((c) => carName(c, true)).join(" och ");
  const urval = nya.length > 1 ? nya : cars, snal = bast(urval, (c) => -c.mil), lang = bast(urval, (c) => Math.round(rv(c)));
  const F = markesFil(b), under = grupper.size, el = (n) => `${n} ${n === 1 ? "version" : "versioner"}`;
  written.push(page({
    file: F,
    crumb: b,
    title: `${agare(b)} elbilar – förbrukning, räckvidd och laddkostnad`,
    description: `Jämför ${cars.length} versioner av ${agare(b)} elbilar: förbrukning i kWh per mil, räckvidd sommar och vinter och vad de kostar att ladda.`,
    active: "",
    body: `  <main class="wrap prose">
    <h1>${agare(b)} elbilar: förbrukning, räckvidd och laddkostnad</h1>
    <p class="lead">${nya.length > 1 ? "Av bilarna som säljs nu drar" : "Här drar"} ${namn(snal)} minst, ungefär ${fmt(snal[0].mil, 2)} kWh per mil. Längst räckvidd har ${namn(lang)}, ungefär ${fmt(rv(lang[0]))} mil.</p>
${under > 3 ? `    <nav class="toc" aria-label="Modeller">
      ${[...grupper.keys()].map((m) => `<a href="#${modellId(m)}">${esc(m)}</a>`).join("\n      ")}
    </nav>
` : ""}    <p class="hint">Räckvidden är ungefärlig vid blandad körning, med värdet vid −10 °C under. Laddkostnaden är räknad på ${EXPRIS_TXT} per kWh med cirka 10 procent laddförluster.${cars.some((c) => c.bild) ? " Illustrationerna är AI-genererade." : ""}</p>

    ${[...grupper].map(([m, l]) => {
      const mil = l.map((c) => c.mil), bild = l.find((c) => c.bild), full = carName({ ...l[0], model: m });
      return `<section class="mk" id="${modellId(m)}">
      <div class="mk-topp"><h2>${esc(full)}</h2>${bild ? carImg(bild, true, `alt="" loading="lazy"`) : ""}</div>
      <p>${l.length > 1 ? `${esc(full)} drar ungefär ${spann(mil, 2, "kWh per mil")}${Math.min(...mil) === Math.max(...mil) ? " i alla versioner" : ", beroende på version"}. Räckvidden är ${spann(l.map(rv), 0, "mil")}, och en mil kostar ungefär ${spann(l.map((c) => c.mil / LOSS * EXPRIS), 2, "kr")} hemma.` : `${esc(full)} drar ungefär ${fmt(l[0].mil, 2)} kWh per mil, så en mil kostar ungefär ${fmt(l[0].mil / LOSS * EXPRIS, 2)}\u00a0kr hemma.`}</p>
      <div class="table-scroll card">
        <table class="price-table mk-tab">
          <thead><tr><th scope="col">Version</th><th scope="col">kWh/mil</th><th scope="col">Räckvidd</th><th scope="col">20–80\u00a0%</th></tr></thead>
          <tbody>
            ${l.map((c) => { const ar = period(c) || carSandbox.window.voltladdExtra(c); return `<tr><td><a href="${carFile(c)}">${esc(carName(c, true).replace(full + " ", "").replace(/^\/.*/, carName(c, true)))}</a><small>${[`${fmt(c.kwh, c.kwh % 1 ? 1 : 0)}\u00a0kWh`, ar, carSandbox.window.voltladdSe(c)].filter(Boolean).join(" · ")}</small></td><td>${fmt(c.mil, 2)}</td><td>${fmt(rv(c))}\u00a0mil<small>${fmt(rvK(c))} i kyla</small></td><td>${fmt(c.kwh * 0.6 / LOSS * EXPRIS)}\u00a0kr</td></tr>`; }).join("\n            ")}
          </tbody>
        </table>
      </div>
    </section>`;
    }).join("\n    ")}

    <h2 id="mer">Gå vidare</h2>
    <ul class="guide-list">
      <li><a href="jamfor-elbilar.html#${urval.slice(0, 2).map((c) => c.id).join("+")}">Jämför två eller tre bilar</a></li>
      <li><a href="vad-kostar-det-att-ladda-elbil.html">Vad kostar det att ladda en elbil?</a></li>
      <li><a href="elbil-vinter.html">Elbil på vintern</a></li>
      <li><a href="bilar.html">Alla ${CARS.length} elbilar</a></li>
    </ul>
    <p class="hint">Värdena är avrundade och skiljer sig med årsmodell, utrustning, körsätt och väder. Batteristorleken är den del som går att använda.</p>
  </main>`
  }));
}

// ---------- Elbilsåret 2026 ----------

written.push(page({
  file: "elbilsaret-2026.html",
  title: `Elbilsåret 2026 – så mycket skilde priset på laddningen | ${NAME}`,
  description: `Samma laddning kostade ${arKr(ARET.SE3.lag, "SE3")} den ${arDag(ARET.SE3.lag)} och ${arKr(ARET.SE3.hog, "SE3")} den ${arDag(ARET.SE3.hog)} i Stockholm. Se årets billigaste och dyraste dag för din elbil.`,
  active: "",
  ogImage: "og-elbilsaret-2026.png",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("aret.js")}"></script>`,
  body: `  <main class="wrap prose">
    <h1>Elbilsåret 2026</h1>
    <p class="lead">Samma laddning kostade ${arKr(ARET.SE3.lag, "SE3")} den ${arDag(ARET.SE3.lag)} och ${arKr(ARET.SE3.hog, "SE3")} den ${arDag(ARET.SE3.hog)} i Stockholm. Hur blev året för din bil?</p>

    <div class="card">
      <div class="field"><label class="label" for="ar-car">Din elbil</label><select id="ar-car"></select></div>
      <template id="ar-kryss"><button type="button" class="car-clear" aria-label="Ta bort vald bil"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m8.2 8.2 7.6 7.6M15.8 8.2l-7.6 7.6" stroke="var(--fill)" stroke-width="2.1" stroke-linecap="round"/></svg></button></template>
      <p class="label ar-omr" id="ar-omr">Var laddar du?</p>
      <div class="segmented" role="radiogroup" aria-labelledby="ar-omr">
        ${Object.keys(AREAS).map((a) => `<label><input type="radio" name="ar-area" value="${a}"${a === "SE3" ? " checked" : ""}><span>${a}<small>${AREAS[a].city}</small></span></label>`).join("\n        ")}
      </div>
    </div>
    <p class="hint" id="ar-laddar" role="status">Hämtar årets elpriser…</p>

    <div id="ar-ut" hidden>
      <section class="card ar-svar" aria-labelledby="ar-namn">
        <h2 id="ar-namn"></h2>
        <p class="ar-var" id="ar-var"></p>
        <dl class="ar-tva">
          <div><dt>Billigaste dagen</dt><dd id="ar-lag"></dd><dd class="ar-dag" id="ar-lagdag"></dd></div>
          <div class="ar-dyr"><dt>Dyraste dagen</dt><dd id="ar-hog"></dd><dd class="ar-dag" id="ar-hogdag"></dd></div>
        </dl>
        <p class="ar-ggr" id="ar-ggr"></p>
        <ul class="ar-graf" id="ar-graf" aria-label="Snittkostnad per laddning, månad för månad"></ul>
        <p class="ar-not" id="ar-grafnot"></p>
        <button type="button" class="btn" id="ar-dela">Dela som bild</button>
        <button type="button" class="link-btn" id="ar-lank">Kopiera länken</button>
        <p class="ar-not" id="ar-delat" role="status"></p>
      </section>

      <div class="card">
        <h2 class="ar-h">Ditt laddår</h2>
        <form id="ar-form" class="cmp-form" autocomplete="off">
          <div class="field">
            <label class="label" for="ar-mil">Körsträcka<span class="visually-hidden"> (mil/mån)</span></label>
            <div class="input-unit" style="--u:7"><input data-mil id="ar-mil" type="number" min="1" max="2000" step="5" value="125" inputmode="decimal"><span aria-hidden="true">mil/mån</span></div>
          </div>
        </form>
        <dl class="ar-rader" id="ar-rader">
          <div><dt>Laddningen 2026<small>Till årets snittpris</small></dt><dd id="ar-hela"></dd></div>
          <div><dt>Jämfört med 2025<small>Bara elprisets skillnad, med samma avgifter</small></dt><dd id="ar-diff"></dd></div>
          <div><dt>På veckans billigaste dag<small id="ar-spar"></small></dt><dd id="ar-vecka"></dd></div>
        </dl>
      </div>
    </div>

    <h2 id="sverige">Så såg året ut i Sverige</h2>
    <p>En vanlig laddning på 40\u00a0kWh, den billigaste och den dyraste dagen i varje elområde.</p>
    <div class="table-scroll card">
      <table class="price-table ar-tabell">
        <thead><tr><th scope="col">Elområde</th><th scope="col">Billigast</th><th scope="col">Dyrast</th></tr></thead>
        <tbody>
          ${Object.keys(AREAS).map((a) => `<tr><td>${a} ${AREAS[a].city}</td><td>${arKr(ARET[a].lag, a)}<small>${arDag(ARET[a].lag)}</small></td><td>${arKr(ARET[a].hog, a)}<small>${arDag(ARET[a].hog)}</small></td></tr>`).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p>Elen blev dyrare i hela landet. I ${Object.keys(AREAS).map((a) => `${a} steg snittpriset från ${fmt(ARET[a].forra)} till ${fmt(ARET[a].snitt)} öre/kWh`).join(", i ").replace(/, i (SE4)/, " och i $1")}, inklusive moms men utan avgifter.</p>

    <h2 id="metod">Så har vi räknat</h2>
    <ul>
      <li>Vi använder dygnets snittpris för varje dag. Laddade du under dygnets billigaste timmar blev det mindre, och under de dyraste mer.</li>
      <li>Till elpriset läggs 80 öre/kWh för nätavgift, energiskatt och påslag (68 öre i SE1), med moms. Dina egna avgifter kan vara andra.</li>
      <li>Kostnaden gäller elavtal där priset följer elbörsen. Med fast pris eller månadspris blev det annorlunda.</li>
      <li>Från 20 till 80 procent, med cirka 10 procent laddförluster. Extra förbrukning på vintern är inte inräknad.</li>
    </ul>
    <p>Priserna kommer från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>. Se alla dagar i <a href="elpris-historik.html">elprishistoriken</a>.</p>
    <p class="hint">Skriver du om detta? Använd gärna siffrorna och ange Elladda.nu som källa. <a href="om.html#kontakt">Kontakta oss</a> vid frågor.</p>
    <p class="cta-row"><a class="btn" href="./">Se dagens laddkostnad</a></p>
  </main>`
}));

// ---------- Jämför elbilar ----------

const JF_PAR = [["tesla-model-y-long-range", "volvo-ex40-xc40-recharge"], ["volvo-ex30-extended-range", "kia-ev3-long-range"], ["volkswagen-id-4-pro", "skoda-enyaq-85"], ["polestar-2-long-range", "tesla-model-3-long-range"]]
  .map((ids) => ids.map((id) => { const c = CARS.find((x) => x.id === id); if (!c) throw new Error("okänd bil i JF_PAR: " + id); return c; }));
const FAQ_JF = [
  ["Vilken elbil är billigast att köra?",
    "Den som drar minst el per mil. Förbrukningen avgör milkostnaden, inte batteriets storlek: med samma elpris kostar en bil som drar 1,5 kWh per mil en fjärdedel mindre att köra än en som drar 2,0 kWh."],
  ["Blir det dyrare med ett större batteri?",
    "Det kostar mer att fylla ett större batteri, men du kommer också längre på laddningen. Per mil är kostnaden densamma om bilarna drar lika mycket. Ett stort batteri väger dock mer, vilket ofta höjer förbrukningen lite."],
  ["Varför skiljer sig räckvidden från WLTP?",
    `WLTP är ett standardiserat test. ${NAME} räknar i stället på batteriets användbara storlek och en ungefärlig förbrukning vid blandad körning. Hastighet, väder, däck och last påverkar hur långt du kommer.`]
];

written.push(page({
  file: "jamfor-elbilar.html",
  title: `Jämför elbilar – räckvidd och kostnad per mil | ${NAME}`,
  description: `Jämför två eller tre elbilar sida vid sida: räckvidd sommar och vinter, batteri, laddning och vad de kostar per mil, månad och år med ditt elpris.`,
  active: "bilar",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("jamfor.js")}"></script>`,
  jsonld: { "@context": "https://schema.org", ...faqLd(FAQ_JF) },
  body: `  <main class="wrap prose">
    <h1>Jämför elbilar</h1>
    <p class="lead">Ställ två eller tre elbilar bredvid varandra. Se räckvidden sommar och vinter och vad de kostar att köra per mil, månad och år.</p>

    <h2 id="raknare">Välj bilar</h2>
    <div class="card">
      <div class="jf-bilar">
        ${[1, 2, 3].map((i) => `<div class="field"><label class="label" for="jf-${i}">Bil ${i}</label><select id="jf-${i}"></select></div>`).join("\n        ")}
      </div>
      <template id="jf-kryss"><button type="button" class="car-clear"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m8.2 8.2 7.6 7.6M15.8 8.2l-7.6 7.6" stroke="var(--fill)" stroke-width="2.1" stroke-linecap="round"/></svg></button></template>
      <div id="jf-tom">
        <p><strong>Välj minst två bilar</strong>, eller börja med en vanlig jämförelse:</p>
        <ul class="jf-par">
          ${JF_PAR.map((p) => `<li><a href="#${p.map((c) => c.id).join("+")}">${p.map((c) => esc(carSandbox.window.voltladdName(c, true))).join(" eller ")}</a></li>`).join("\n          ")}
        </ul>
      </div>
      <div id="jf-ut" hidden>
        <p class="jf-svar" id="jf-svar" role="status"></p>
        <table class="jf-tabell" id="jf-tabell" role="table"></table>
      </div>
      <div id="jf-val" hidden>
        <h3>Räkna med ditt eget</h3>
      <form id="jf-form" class="cmp-form brf-form sn-form" autocomplete="off">
        <div class="field">
          <label class="label" for="jf-mil">Körsträcka<span class="visually-hidden"> (mil/mån)</span></label>
          <div class="input-unit" style="--u:7"><input data-mil id="jf-mil" type="number" min="0" max="2000" step="5" value="125" inputmode="decimal"><span aria-hidden="true">mil/mån</span></div>
        </div>
        <div class="field">
          <label class="label" for="jf-el">Elpris hemma<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="jf-el" type="number" min="0" max="20" step="0.01" value="2" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
      </form>
      <p class="hint" id="jf-note">Hämtar elpriset…</p>
        <button type="button" class="btn btn-secondary" id="jf-dela">Dela jämförelsen</button>
        <p class="hint" id="jf-delad" role="status"></p>
        <p class="hint">Ungefärliga värden. Kostnaden gäller el vid hemmaladdning med cirka 10 procent laddförluster, inte skatt, försäkring eller service. Årskostnaden är utan vinterpåslag. Bilbilderna är AI-genererade illustrationer.</p>
      </div>
    </div>

    <h2 id="tank-pa">Tänk på det här när du jämför</h2>
    <ul>
      <li><strong>Förbrukningen avgör milkostnaden.</strong> Kör du mycket betyder några tiondels kWh per mil mer än batteriets storlek.</li>
      <li><strong>Räkna med vintern.</strong> Vid \u221210\u00a0°C räknar vi med att en bil med värmepump drar 25 procent mer, och en utan 35 procent mer. <a href="elbil-vinter.html">Så påverkas räckvidden av kyla</a>.</li>
      <li><strong>Snabbladdningen märks på långresan.</strong> Kör du mest hemifrån spelar den mindre roll. <a href="snabbladdning.html">Vad snabbladdning kostar</a>.</li>
      <li><strong>Hemma räcker oftast 11\u00a0kW.</strong> Då hinner de flesta bilar laddas över natten. <a href="laddbox.html">Så väljer du laddbox</a>.</li>
    </ul>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_JF.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Hittar du inte bilen? <a href="bilar.html">Se alla elbilar</a>.</p>
    <p class="cta-row"><a class="btn" href="./">Se dagens laddkostnad</a></p>
  </main>`
}));

// ---------- Elbil eller bensinbil ----------

const FAQ_EB = [
  ["Är det billigare att köra elbil än bensinbil?",
    "Ja, räknat på drivmedel nästan alltid. En elbil som drar 1,8 kWh per mil kostar ungefär 4 kr per mil med ett totalt elpris på 2 kr per kWh, inklusive laddförluster. En bensinbil som drar 0,65 liter per mil kostar runt 12 kr per mil med bensin för 18,30 kr litern (januari 2027). Skillnaden minskar om du snabbladdar mycket."],
  ["Hur mycket sparar man per år med elbil?",
    "Kör du 1 500 mil om året och laddar hemma sparar du ofta runt 12 000 kronor om året i drivmedel jämfört med en bensinbil, med priserna i januari 2027. Använd räknaren på sidan för att räkna med din bil, din körsträcka och ditt elpris."],
  ["Vad händer om man snabbladdar mycket?",
    "Snabbladdning kostar ofta 5–7,50 kr per kWh utan abonnemang. Laddar du bara på snabbladdare kan elbilen kosta ungefär lika mycket per mil som en bensinbil. Läs mer i guiden om vad snabbladdning kostar."],
  ["Vilka andra kostnader skiljer sig?",
    "Elbilar har låg fordonsskatt och ingen malus, och servicen är ofta billigare eftersom det inte finns motorolja, avgassystem eller kamrem. Inköpspriset är däremot ofta högre, och försäkring och värdeminskning varierar mellan modeller. Jämför därför hela kostnaden för de bilar du funderar på."],
  ["Varför höjdes bensinpriset i december 2026?",
    "Den tillfälliga skattesänkningen på bensin och diesel upphörde den 1 december 2026, vilket höjde priset med ungefär 3 kronor per liter inklusive moms."]
];

written.push(page({
  file: "elbil-eller-bensinbil.html",
  title: `Elbil eller bensinbil – Vad kostar det per mil? | ${NAME}`,
  description: "Räkna ut vad det kostar att köra elbil jämfört med bensinbil och dieselbil per mil, månad och år – för din bil och ditt elområde.",
  active: "guide",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("elbensin.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_EB.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Elbil eller bensinbil – vad kostar det att köra?</h1>
    <p class="lead">En elbil kostar ofta en tredjedel så mycket per mil som en bensinbil – om du laddar hemma. Räkna på din bil och ditt elområde och se vad du sparar per månad och år.</p>${updatedLine("elbil-eller-bensinbil.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#raknare">Räkna på din bil</a>
      <a href="#exempel">Exempel per år</a>
      <a href="#varfor">Varför är elbilen billigare?</a>
      <a href="#andra">Andra kostnader</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="raknare">Räkna på din bil</h2>
    <div class="card">
      <div class="field">
        <label class="label" for="eb-car">Elbil</label>
        <select id="eb-car"></select>
      </div>
      ${pickBox("eb-pick", "så jämför vi vad den kostar per mil med en bensin- och dieselbil.")}
      <form id="eb-form" class="cmp-form brf-form sn-form" autocomplete="off">
        <div class="field">
          <label class="label" for="eb-mil">Körsträcka<span class="visually-hidden"> (mil/mån)</span></label>
          <div class="input-unit" style="--u:7"><input data-mil id="eb-mil" type="number" min="0" max="2000" step="5" value="125" inputmode="decimal"><span aria-hidden="true">mil/mån</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-el">Elpris hemma<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="eb-el" type="number" min="0" max="20" step="0.01" value="2" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-share">Andel snabbladdning<span class="visually-hidden"> (%)</span></label>
          <div class="input-unit" style="--u:1"><input id="eb-share" type="number" min="0" max="100" step="5" value="0" inputmode="decimal"><span aria-hidden="true">%</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-fast">Snabbladdning<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="eb-fast" type="number" min="0" max="20" step="0.1" value="6.5" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-petrol">Bensinpris<span class="visually-hidden"> (kr/l)</span></label>
          <div class="input-unit" style="--u:4"><input id="eb-petrol" type="number" min="0" max="50" step="0.1" value="18.3" inputmode="decimal"><span aria-hidden="true">kr/l</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-lpm">Bensinbil förbrukar<span class="visually-hidden"> (l/mil)</span></label>
          <div class="input-unit" style="--u:5"><input id="eb-lpm" type="number" min="0.1" max="3" step="0.05" value="0.65" inputmode="decimal"><span aria-hidden="true">l/mil</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-diesel">Dieselpris<span class="visually-hidden"> (kr/l)</span></label>
          <div class="input-unit" style="--u:4"><input id="eb-diesel" type="number" min="0" max="50" step="0.1" value="22" inputmode="decimal"><span aria-hidden="true">kr/l</span></div>
        </div>
        <div class="field">
          <label class="label" for="eb-dpm">Dieselbil förbrukar<span class="visually-hidden"> (l/mil)</span></label>
          <div class="input-unit" style="--u:5"><input id="eb-dpm" type="number" min="0.1" max="3" step="0.05" value="0.55" inputmode="decimal"><span aria-hidden="true">l/mil</span></div>
        </div>
      </form>
      <p class="hint" id="eb-el-note">Hämtar elpriset…</p>
      <ul class="cmp-rows" id="eb-rows" data-needs-car></ul>
      <p class="summary" id="eb-summary" data-needs-car></p>
      <p class="hint">Bara drivmedel – inte skatt, försäkring, service eller värdeminskning. <span id="eb-loss">Elbilen räknas med cirka 10 procent laddförluster hemma och 5 procent vid snabbladdning.</span> Bensin- och dieselpriset är ungefärliga listpriser i januari 2027 – ändra till priset vid din mack.</p>
    </div>

    <h2 id="exempel">Exempel: 1 500 mil om året</h2>
    <p>Med priser från januari 2027 och laddning hemma. Elbilens kostnad räknas med cirka 10 procent laddförluster.</p>
    <div class="table-scroll">
      <table class="price-table sn-table">
        <thead><tr><th scope="col">Bil</th><th scope="col">Per mil</th><th scope="col">Per år</th></tr></thead>
        <tbody>
          <tr><td>Elbil, 1,8 kWh/mil (2 kWh/mil med laddförluster), el 2 kr/kWh</td><td>4,00 kr</td><td>6 000 kr</td></tr>
          <tr><td>Bensinbil, 0,65 l/mil, 18,30 kr/l</td><td>11,90 kr</td><td>17 840 kr</td></tr>
          <tr><td>Dieselbil, 0,55 l/mil, 22 kr/l</td><td>12,10 kr</td><td>18 150 kr</td></tr>
        </tbody>
      </table>
    </div>
    <p>Elbilen sparar alltså runt 12 000 kronor om året i drivmedel i det här exemplet. Laddar du på de billigaste timmarna blir skillnaden större – se <a href="./">när elen är billigast idag</a>.</p>

    ${ad("Sänk elpriset för laddningen", "Med ett elavtal med kvartspris kan du ladda när elen är som billigast. Jämför elavtal.")}

    <h2 id="varfor">Varför är elbilen billigare att köra?</h2>
    <ul>
      <li><strong>Elmotorn är effektiv.</strong> En elbil gör om det mesta av energin till rörelse, medan en bensinmotor förlorar största delen som värme.</li>
      <li><strong>El är billigare än bensin per energimängd</strong>, särskilt när du laddar hemma på natten.</li>
      <li><strong>Elbilen tar tillbaka energi</strong> när den bromsar och i nedförsbackar.</li>
    </ul>
    <p>Skillnaden blir mindre på vintern, när elbilen drar mer, och om du laddar mycket på dyra snabbladdare. Läs mer om <a href="snabbladdning.html">vad snabbladdning kostar</a>.</p>

    <h2 id="andra">Andra kostnader att räkna med</h2>
    <ul>
      <li><strong>Fordonsskatt:</strong> elbilar betalar låg fordonsskatt och ingen malus. Bensin- och dieselbilar betalar mer ju mer koldioxid de släpper ut, och diesel har dessutom ett tillägg. Se exakt skatt för en bil hos <a href="https://www.transportstyrelsen.se/sv/vagtrafik/fordon/Fordonsskatt/" rel="noopener" target="_blank">Transportstyrelsen</a>.</li>
      <li><strong>Service:</strong> ofta billigare för elbilar – inga oljebyten, ingen kamrem och inget avgassystem. Däck och bromsvätska behöver fortfarande ses över.</li>
      <li><strong>Inköpspris:</strong> elbilar kostar ofta mer att köpa. Hur snabbt det lönar sig beror på hur långt du kör.</li>
      <li><strong>Laddbox:</strong> en engångskostnad om du ska ladda hemma, men ger snabbare och säkrare laddning. Läs <a href="laddbox.html">guiden om laddbox</a>.</li>
      <li><strong>Försäkring och värdeminskning:</strong> varierar mellan modeller – jämför de bilar du är intresserad av.</li>
    </ul>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_EB.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Exemplen är ungefärliga och gäller priser i januari 2027. Elpriset i räknaren fylls i med snittet i ditt elområde de senaste 365 dagarna, eller med ditt fasta pris om du har valt det. Ändrar du priset räknas det med ditt eget.</p>
    <p class="cta-row"><a class="btn" href="./">Se dagens laddkostnad</a></p>
  </main>`
}));

// ---------- Elbil på vintern ----------

const FAQ_VINTER = [
  ["Hur mycket kortare blir räckvidden på vintern?",
    "Räkna med ungefär 10 procent kortare räckvidd runt noll, 20–25 procent vid −10 grader och 30–35 procent i sträng kyla runt −20 grader, jämfört med bilens snitt över året. Jämfört med tillverkarens WLTP-siffra blir skillnaden större. Det beror mest på att kupén ska värmas och att ett kallt batteri är trögare. Bilar med värmepump tappar ofta mindre."],
  ["Kan batteriet frysa sönder?",
    "Det är ovanligt att batteriet skadas av vanlig svensk vinterkyla, men i sträng kyla kan bilen tillfälligt sluta fungera. Nissan varnar till exempel för att batteriet i Leaf kan frysa vid −25 grader eller kallare, och då går det varken att köra eller ladda förrän det blivit varmare. Alla bilar värmer inte batteriet själva, och de som gör det kan behöva vara inkopplade eller ha tillräckligt med laddning. Ska bilen stå länge i sträng kyla: koppla in den om du kan, undvik låg laddnivå och läs i bilens manual vad som gäller. I mildare kyla begränsar bilen ofta laddeffekten och regenereringen tills batteriet blivit varmare."],
  ["Ska jag ladda till 100 procent på vintern?",
    "Till vardags räcker det oftast att ladda till 80–90 procent, som annars. Inför en lång resa i kyla är det bra att ladda fullt strax före avresan, så att batteriet dessutom är varmt när du åker. Undvik att låta bilen stå länge med väldigt låg laddnivå i sträng kyla."],
  ["Vad händer om jag fastnar i en bilkö i snöstorm?",
    "En elbil som står still drar el bara till värme och elektronik, ofta i storleksordningen 1–3 kW. Med en ordentlig laddnivå kan den därför hålla kupén varm i många timmar. Ha gärna lite marginal i batteriet när det är risk för oväder, precis som du skulle ha bensin i tanken."],
  ["Lönar det sig att förvärma bilen?",
    "Ja, om bilen är inkopplad. Då tas värmen från elnätet i stället för batteriet, och du startar med varm kupé och varmare batteri, vilket ger längre räckvidd. Ställ in avresetiden i bilens app så sköts det automatiskt."],
  ["Varför laddar bilen långsammare när det är kallt?",
    "Ett kallt batteri tål inte lika hög laddeffekt, så bilen sänker effekten för att skona det. På snabbladdare går det därför ofta långsammare i kyla. Många bilar kan förvärma batteriet om du väljer laddstationen som mål i bilens navigation."]
];

{
  const vMil = 1.8, vF = WINTER.cold.use, vMon = 125;
  const vLoss = WINTER.cold.loss; // laddförluster vid −10 °C, som vinterläget i kalkylatorn
  const sumKr = (vMil / LOSS) * EXPRIS, winKr = (vMil * vF / vLoss) * EXPRIS, win25 = (vMil * vF / vLoss) * 2.5;
  written.push(page({
    file: "elbil-vinter.html",
    title: `Elbil på vintern – räckvidd, laddning och kostnad i kyla | ${NAME}`,
    description: "Hur mycket kortare blir elbilens räckvidd i kyla, och vad kostar vintern extra? Räkna på din bil och få tips om förvärmning och laddning på vintern.",
    active: "guide",
    jsonld: { "@context": "https://schema.org", ...faqLd(FAQ_VINTER) },
    body: `  <main class="wrap prose">
    <h1>Elbil på vintern – räckvidd, laddning och kostnad</h1>
    <p class="lead">I kyla drar elbilen mer el och räckvidden blir kortare. Här ser du hur mycket för din bil, vad det kostar och hur du gör vintern billigare.</p>${updatedLine("elbil-vinter.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#rackvidd">Hur mycket kortare räckvidd?</a>
      <a href="#raknare">Räkna på din bil</a>
      <a href="#laddning">Laddning i kyla</a>
      <a href="#tips">Tips för vintern</a>
      <a href="#kostnad">Vad kostar vintern?</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="rackvidd">Hur mycket kortare blir räckvidden?</h2>
    <p>Räkna med ungefär <strong>10 procent kortare räckvidd</strong> runt noll, <strong>20–25 procent</strong> vid −10 grader och 30–35 procent i sträng kyla runt −20 grader, jämfört med bilens snitt över året. Jämfört med tillverkarens WLTP-siffra blir skillnaden större. Skillnaden mellan bilar är stor – en bil med värmepump tappar ofta mindre än en utan.</p>
    <ul>
      <li><strong>Kupén ska värmas.</strong> En bensinmotor ger spillvärme gratis, men elbilen måste ta värmen från batteriet.</li>
      <li><strong>Kallt batteri är trögare.</strong> Bilen behöver ofta värma batteriet, och regenereringen när du bromsar kan vara begränsad tills det blivit varmt.</li>
      <li><strong>Vinterdäck, snö och kall luft</strong> ger högre rullmotstånd och luftmotstånd.</li>
      <li><strong>Korta resor drar mest.</strong> Det mesta av energin går åt till att värma upp bilen, och den hinner aldrig bli riktigt varm.</li>
    </ul>

    <h2 id="raknare">Räkna på din bil</h2>
    <p>I <a href="./#vinter">kalkylatorn</a> kan du räkna med vinter för just din bil. Slå på <strong>Räkna med temperatur</strong> under Temperatur och laddförluster och välj hur kallt det är, eller hämta temperaturen där du är. Då räknas laddningen, månadskostnaden och kostnaden per mil om med vinterförbrukning och dagens elpris.</p>
    <div class="table-scroll">
      <table class="price-table sn-table">
        <thead><tr><th scope="col">Kortare räckvidd</th><th scope="col">Med värmepump</th><th scope="col">Utan värmepump</th></tr></thead>
        <tbody>
          ${[["Mild (0 °C)", "mild"], ["Kall (−10 °C)", "cold"], ["Sträng (−20 °C)", "harsh"]].map(([t, k]) => { const w = WINTER[k], p = (u) => `ca ${Math.round((1 - 1 / u) * 100)} %`; return `<tr><td>${t}</td><td>${p(w.use)}</td><td>${p(w.useNoHp)}</td></tr>`; }).join("\n          ")}
        </tbody>
      </table>
    </div>
    <p class="hint">Jämfört med blandad körning i snitt över året. Kalkylatorn vet vilka bilar som saknar värmepump. Är värmepump tillval och din bil saknar den drar den mer än vad som visas. Laddförlusterna ökar också, från cirka 10 procent till 13, 15 respektive 18 procent, eftersom batteriet värms under laddningen. Korta resor drar ännu mer. Hur mycket just din bil drar beror också på körsätt, fart och om du förvärmer.</p>
    <p class="cta-row"><a class="btn" href="./#vinter">Räkna med vinter i kalkylatorn</a></p>

    <h2 id="laddning">Laddning i kyla</h2>
    <ul>
      <li><strong>Hemma:</strong> laddningen fungerar som vanligt, men en del av elen går åt till att värma batteriet, så förlusterna blir lite större. Från ett vanligt uttag med låg effekt kan förlusterna bli märkbara. Med en <a href="laddbox.html">laddbox</a> går det snabbare och effektivare.</li>
      <li><strong>Snabbladdning:</strong> ett kallt batteri tål inte full effekt, så laddningen går långsammare. Välj laddstationen som mål i bilens navigation – många bilar förvärmer då batteriet på vägen. Ladda gärna direkt efter en längre körning, när batteriet är varmt. <a href="snabbladdning.html">Vad kostar snabbladdning? →</a></li>
      <li><strong>Laddnivå:</strong> ha lite mer marginal än på sommaren. Det tar längre tid att ladda och räckvidden är kortare, så vänta inte tills batteriet nästan är tomt.</li>
    </ul>

    <h2 id="tips">Tips för vintern</h2>
    <ol class="steps">
      <li><strong>Förvärm medan bilen är inkopplad.</strong> Då tas värmen från elnätet i stället för batteriet. Ställ in avresetiden i bilens app.</li>
      <li><strong>Förvärm och ladda när elen är billig.</strong> Schemalägg laddningen till nattens billigaste timmar – <a href="./">kalkylatorn</a> visar när.</li>
      <li><strong>Använd sätes- och rattvärme.</strong> De drar mycket mindre el än att värma hela kupén, så du kan ha några grader lägre i bilen.</li>
      <li><strong>Parkera i garage om du kan.</strong> Ett varmare batteri ger längre räckvidd och snabbare laddning.</li>
      <li><strong>Kontrollera lufttrycket.</strong> Trycket i däcken sjunker när det blir kallt, och för lågt tryck ökar förbrukningen.</li>
      <li><strong>Kör mjukt.</strong> Lugna accelerationer och lite lägre fart gör större skillnad när det är kallt.</li>
    </ol>

    <h2 id="kostnad">Vad kostar vintern extra?</h2>
    <p>Vintern blir dyrare av två skäl: bilen drar mer el, och elpriset är ofta högre på vintern. Ett exempel med en bil med värmepump som drar ${fmt(vMil, 1)} kWh/mil i snitt över året (ca ${fmt(vMil / LOSS, 1)} kWh med laddförluster) och kör ${vMon} mil i månaden:</p>
    <div class="table-scroll">
      <table class="price-table sn-table">
        <thead><tr><th scope="col">Läge</th><th scope="col">Per mil</th><th scope="col">Per månad</th></tr></thead>
        <tbody>
          <tr><td>Snitt över året, el ${fmt(EXPRIS, 2)} kr/kWh</td><td>${fmt(sumKr, 2)} kr</td><td>${fmt(sumKr * vMon)} kr</td></tr>
          <tr><td>−10 °C, el ${fmt(EXPRIS, 2)} kr/kWh</td><td>${fmt(winKr, 2)} kr</td><td>${fmt(winKr * vMon)} kr</td></tr>
          <tr><td>−10 °C, el 2,50 kr/kWh</td><td>${fmt(win25, 2)} kr</td><td>${fmt(win25 * vMon)} kr</td></tr>
        </tbody>
      </table>
    </div>
    <p>En kall vintermånad kan alltså kosta några hundralappar mer än en sommarmånad. Elbilen är ändå oftast billigare per mil än en bensinbil – <a href="elbil-eller-bensinbil.html">jämför här</a>. Se hur elpriset brukar variera över året i <a href="elpris-historik.html">elprishistoriken</a>.</p>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_VINTER.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Siffrorna är ungefärliga och varierar mellan bilar, körsätt och väder. Exemplen räknas med cirka 10 procent laddförluster i milt väder och 15 procent vid −10 °C.</p>
    <p class="cta-row"><a class="btn" href="./">Se när det är billigast att ladda idag</a></p>
  </main>`
  }));
}

// ---------- Snabbladdning ----------

const FAQ_SNABB = [
  ["Vad kostar det att snabbladda en elbil?",
    "Utan abonnemang kostar snabbladdning i Sverige oftast mellan 5 och 7,50 kr per kWh (december 2026). Med abonnemang eller medlemskap kan priset bli runt 3,40–4,50 kr per kWh, men då betalar du också en månadsavgift. Priset skiljer sig mellan operatörer, platser och ibland tid på dygnet, så kontrollera alltid priset i appen innan du laddar."],
  ["Hur mycket dyrare är snabbladdning än att ladda hemma?",
    "Ofta två till fyra gånger så dyrt. Hemma betalar du ungefär 1,50–2,50 kr per kWh inklusive nätavgift, skatt och moms. Snabbladdning utan abonnemang ligger oftast på 5–7,50 kr per kWh."],
  ["Lönar sig ett laddabonnemang?",
    "Det beror på hur mycket du snabbladdar. Dela månadsavgiften med hur mycket billigare varje kWh blir. Kostar abonnemanget 135 kr i månaden och sänker priset från 6,50 till 3,90 kr per kWh lönar det sig om du laddar mer än cirka 52 kWh i månaden – ungefär en laddning från 10 till 80 procent i en mellanstor elbil. Många operatörer låter dig avsluta abonnemanget månadsvis, så det kan löna sig att bara ha det de månader du åker långt."],
  ["Varför ska man bara snabbladda till 80 procent?",
    "Över ungefär 80 procent sänker bilen laddeffekten kraftigt för att skona batteriet. De sista procenten tar därför lång tid, och hos operatörer som tar betalt per minut eller har tidsavgift blir de dyra. Det går oftast snabbare att köra vidare och ladda igen."],
  ["Är snabbladdning dåligt för batteriet?",
    "Enstaka snabbladdningar på resor är inget problem för moderna elbilar. Batteriet mår bäst av att till vardags laddas långsammare hemma, men tillverkarna räknar med att bilen snabbladdas ibland."]
];

written.push(page({
  file: "snabbladdning.html",
  title: `Vad kostar snabbladdning? Jämför med att ladda hemma | ${NAME}`,
  description: "Vad kostar det att snabbladda elbilen jämfört med att ladda hemma? Prisnivåer för snabbladdare, när ett laddabonnemang lönar sig och en räknare för din bil.",
  active: "guide",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("snabb.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_SNABB.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Vad kostar snabbladdning?</h1>
    <p class="lead">Snabbladdning är smidigt på resan, men kostar ofta flera gånger mer än att ladda hemma. Här ser du vad det brukar kosta, när ett abonnemang lönar sig och vad det blir för just din bil.</p>${updatedLine("snabbladdning.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#priser">Prisnivåer</a>
      <a href="#abonnemang">Lönar sig abonnemang?</a>
      <a href="#raknare">Räkna på din bil</a>
      <a href="#tips">Ladda billigare på resan</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="priser">Vad kostar det per kWh?</h2>
    <p>Ungefärliga prisnivåer i Sverige i december 2026, inklusive moms:</p>
    <div class="table-scroll">
      <table class="price-table sn-table">
        <thead><tr><th scope="col">Var du laddar</th><th scope="col">Pris per kWh</th></tr></thead>
        <tbody>
          <tr><td>Hemma (elpris, nätavgift, skatt och moms)</td><td>ca 1,50–2,50 kr</td></tr>
          <tr><td>Snabbladdare utan abonnemang</td><td>ca 5–7,50 kr</td></tr>
          <tr><td>Snabbladdare med abonnemang eller medlemskap</td><td>ca 3,40–4,50 kr<br>+ 65–139 kr/mån</td></tr>
        </tbody>
      </table>
    </div>
    <ul>
      <li>Priset skiljer sig mellan operatörer och platser. Vissa operatörer har <strong>lägre pris på natten</strong> och högre när det är mest trafik.</li>
      <li>Ofta blir det billigare att betala i operatörens egen app än med kort direkt i laddaren.</li>
      <li>På Teslas Superchargers betalar Teslaägare lägre pris än andra. Andra bilar kan ladda där på många platser, men till högre pris om de inte har ett medlemskap.</li>
      <li>Vissa laddare har <strong>tidsavgift</strong> om bilen står kvar efter att laddningen är klar.</li>
    </ul>
    <p>Priserna ändras ofta. <strong>Kontrollera alltid priset i operatörens app eller på laddaren</strong> innan du börjar ladda.</p>

    <h2 id="abonnemang">När lönar sig ett abonnemang?</h2>
    <p>Ett abonnemang sänker priset per kWh mot en fast månadsavgift. <strong>Gränsen är månadsavgiften delad med hur mycket billigare varje kWh blir</strong>, så den skiljer sig mycket mellan operatörer. Snabbladdar du sällan är det billigare att betala per tillfälle. Kan du avsluta abonnemanget månadsvis kan du ha det bara de månader du åker långt.</p>
    <p>Två räkneexempel: 135 kr ÷ (6,50 − 3,90 kr) ≈ 52 kWh i månaden, ungefär en laddning från 10 till 80 procent i en mellanstor elbil. Är rabatten liten går gränsen högre: 79 kr ÷ (3,40 − 2,72 kr) ≈ 116 kWh. Jämför priserna på samma laddare och tid på dygnet. Räknaren nedan gör det åt dig.</p>

    <h2 id="raknare">Räkna på din bil</h2>
    <div class="card">
      <div class="field">
        <label class="label" for="sn-car">Bil</label>
        <select id="sn-car"></select>
      </div>
      ${pickBox("sn-pick", "så räknar vi ut vad snabbladdningen kostar per månad.")}
      <form id="sn-form" class="cmp-form brf-form sn-form" autocomplete="off">
        <div class="field">
          <label class="label" for="sn-mil">Körsträcka<span class="visually-hidden"> (mil/mån)</span></label>
          <div class="input-unit" style="--u:7"><input data-mil id="sn-mil" type="number" min="0" max="2000" step="5" value="125" inputmode="decimal"><span aria-hidden="true">mil/mån</span></div>
        </div>
        <div class="field">
          <label class="label" for="sn-share">Andel snabbladdning<span class="visually-hidden"> (%)</span></label>
          <div class="input-unit" style="--u:1"><input id="sn-share" type="number" min="0" max="100" step="5" value="20" inputmode="decimal"><span aria-hidden="true">%</span></div>
        </div>
        <div class="field">
          <label class="label" for="sn-home">Elpris hemma<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="sn-home" type="number" min="0" max="20" step="0.1" value="2" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="sn-drop">Snabbladdning utan abonnemang<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="sn-drop" type="number" min="0" max="20" step="0.1" value="6.5" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="sn-sub">Snabbladdning med abonnemang<span class="visually-hidden"> (kr/kWh)</span></label>
          <div class="input-unit" style="--u:6"><input id="sn-sub" type="number" min="0" max="20" step="0.1" value="3.9" inputmode="decimal"><span aria-hidden="true">kr/kWh</span></div>
        </div>
        <div class="field">
          <label class="label" for="sn-fee">Abonnemangets avgift<span class="visually-hidden"> (kr/mån)</span></label>
          <div class="input-unit" style="--u:6"><input id="sn-fee" type="number" min="0" max="1000" step="1" value="135" inputmode="decimal"><span aria-hidden="true">kr/mån</span></div>
        </div>
      </form>
      <ul class="cmp-rows" id="sn-rows" data-needs-car></ul>
      <p class="hint" id="sn-note" data-needs-car></p>
      <p class="hint">Räknaren utgår från bilens ungefärliga blandade förbrukning.<span id="sn-loss"> Laddförlusterna är cirka 10 procent hemma, där elmätaren mäter allt som går åt, och 5 procent vid snabbladdning, där du betalar för elen som lämnar laddaren.</span> Fyll i priserna från din egen operatör och ditt elavtal.</p>
    </div>
    <p>Vill du veta vad elen hemma kostar just idag? <a href="./">Se dagens laddkostnad och billigaste laddtid</a>.</p>

    <h2 id="tips">Så laddar du billigare på resan</h2>
    <ol class="steps">
      <li><strong>Ladda fullt hemma innan du åker.</strong> Varje kWh från hemmaladdningen är oftast flera kronor billigare.</li>
      <li><strong>Ladda mellan ungefär 10 och 80 procent.</strong> Då laddar bilen som snabbast, och du betalar inte för långsamma minuter.</li>
      <li><strong>Jämför operatörerna längs vägen</strong> – se <a href="laddstationer.html">laddstationer på kartan</a> – och skaffa deras appar i förväg. Priset kan skilja flera kronor per kWh.</li>
      <li><strong>Utnyttja nattpris</strong> hos de operatörer som har det, om du ändå ska stanna.</li>
      <li><strong>Ladda på destinationen.</strong> Hotell och parkeringar har ofta långsammare laddare som är billigare eller ingår.</li>
      <li><strong>Ta abonnemang bara när det lönar sig</strong> – till exempel en månad med en lång semesterresa.</li>
      <li><strong>Förvärm batteriet på vintern.</strong> Välj laddstationen som mål i bilens navigation, så laddar bilen snabbare när du kommer fram. <a href="elbil-vinter.html">Mer om elbil på vintern →</a></li>
    </ol>

    ${adBox("laddbox", "Ladda billigare hemma", "Med laddbox hemma laddar du snabbare och kan välja de billigaste timmarna. Jämför priser inklusive installation.")}

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_SNABB.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Prisnivåerna är ungefärliga, gäller december 2026 och kommer från operatörernas och jämförelsesajters uppgifter. Kontrollera aktuellt pris hos operatören.</p>
    <p class="cta-row"><a class="btn" href="guide.html">Fler tips för billig laddning</a></p>
  </main>`
}));

// ---------- Effektavgift ----------

const FAQ_EFF = [
  ["Vad är effektavgift?",
    "En effektavgift är en del av elnätsavgiften som beror på hur mycket el du använder samtidigt, mätt i kilowatt (kW), i stället för bara hur mycket el du använder totalt (kWh). Ofta räknas den på medelvärdet av dina högsta timmar under månaden."],
  ["Har alla nätbolag effektavgift?",
    "Nej. Kravet på att alla elnätsbolag skulle införa effektavgift till 2027 stoppades i mars 2026, och föreskrifterna upphävdes i juni. Nu bestämmer varje nätbolag själv. Vissa har effektavgift, andra har tagit bort den eller aldrig infört den. Kontrollera ditt nätbolags prislista."],
  ["Kan jag byta nätbolag för att slippa effektavgift?",
    "Nej. Elnätet är ett monopol – nätbolaget bestäms av var du bor. Du kan däremot byta elhandelsbolag fritt, men det påverkar inte nätavgiften."],
  ["Hur mycket dyrare blir det att ladda elbilen med effektavgift?",
    "Det beror på när du laddar. Laddar du med 11 kW samtidigt som husets övriga förbrukning är som högst kan avgiften öka med flera hundra kronor i månaden. Laddar du på natten, eller med lägre effekt, blir ökningen ofta liten eller ingen."],
  ["Hjälper lastbalansering mot effektavgiften?",
    "Ja, delvis. Lastbalansering sänker laddeffekten när huset drar mycket ström. Det skyddar huvudsäkringen och håller topparna nere. Ännu bättre är att schemalägga laddningen till natten."]
];

written.push(page({
  file: "effektavgift.html",
  title: `Effektavgift och elbil – Så påverkas din nätavgift | ${NAME}`,
  description: "Vad är effektavgift och hur påverkar den laddningen av elbilen? Räkna ut vad laddningen kostar i effektavgift och se hur du håller nere dina effekttoppar.",
  active: "guide",
  scripts: `\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("effekt.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_EFF.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Effektavgift och elbil</h1>
    <p class="lead">Har ditt elnätsbolag effektavgift kan det spela stor roll <em>när</em> och med vilken effekt du laddar elbilen. Här är hur det fungerar och hur du undviker onödiga kostnader.</p>${updatedLine("effektavgift.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#vad">Vad är effektavgift?</a>
      <a href="#lage">Läget 2026</a>
      <a href="#rakna">Räkna på din laddning</a>
      <a href="#tips">Så håller du nere topparna</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="vad">Vad är effektavgift?</h2>
    <p>Elnätsavgiften betalar du till nätbolaget där du bor. Traditionellt består den av en fast avgift och en avgift per kWh. Med <strong>effektavgift</strong> betalar du också för hur hög din förbrukning är <em>samtidigt</em>, mätt i kilowatt (kW).</p>
    <p>Ett vanligt upplägg är att nätbolaget tar medelvärdet av dina tre högsta timmar under månaden, ofta från tre olika dygn, och tar betalt per kW. Hos vissa nätbolag räknas bara dagtid, eller så räknas nattimmar till halva effekten. Detaljerna skiljer sig mellan nätbolagen.</p>
    <p>En elbil som laddar med 11 kW är ofta det som drar mest i hela huset. Om laddningen sker samtidigt som spisen, tvättmaskinen och värmen är igång kan toppen – och avgiften – bli betydligt högre.</p>

    <h2 id="lage">Läget 2026: alla har inte effektavgift</h2>
    <p>Tidigare skulle alla elnätsbolag vara tvungna att införa effektavgift senast 2027. I mars 2026 stoppade regeringen det kravet, och i juni 2026 <a href="https://ei.se/konsument/el/elnatsavgiften-och-elnatsreglering/effektavgifter" rel="noopener" target="_blank">upphävde Energimarknadsinspektionen föreskrifterna</a>. Effektavgifter är fortfarande tillåtna, så nu bestämmer varje nätbolag själv. Ett förslag till en ny modell ska vara klart senast den 12 april 2027. Ellevio, ett av de största nätbolagen, tog till exempel bort sin effektavgift för villakunder den 1 juni 2026, medan andra nätbolag har kvar sin.</p>
    <p><strong>Så tar du reda på vad som gäller för dig:</strong> titta på din elnätsfaktura eller på ditt nätbolags prislista. Står det &rdquo;effektavgift&rdquo;, &rdquo;effekttariff&rdquo; eller ett pris i kr/kW har du effektavgift.</p>

    <h2 id="rakna">Räkna på din laddning</h2>
    <div class="card">
      <form id="ef-form" class="cmp-form" autocomplete="off">
        <div class="field">
          <label class="label" for="ef-price">Effektavgift per månad<span class="visually-hidden"> (kr/kW)</span></label>
          <div class="input-unit" style="--u:5"><input id="ef-price" type="number" min="0" max="500" step="1" value="50" inputmode="decimal"><span aria-hidden="true">kr/kW</span></div>
        </div>
        <div class="field">
          <label class="label" for="ef-top">Husets högsta effekt<span class="visually-hidden"> (kW)</span></label>
          <div class="input-unit" style="--u:2"><input id="ef-top" type="number" min="0" max="50" step="0.5" value="5" inputmode="decimal"><span aria-hidden="true">kW</span></div>
        </div>
        <div class="field">
          <label class="label" for="ef-power">Laddeffekt</label>
          <select id="ef-power">
            <option value="2.3">2,3 kW</option>
            <option value="3.7">3,7 kW</option>
            <option value="7.4">7,4 kW</option>
            <option value="11" selected>11 kW</option>
            <option value="22">22 kW</option>
          </select>
        </div>
        <label class="toggle check" style="grid-column: 1 / -1"><span>Nattimmar räknas till halva effekten</span><input type="checkbox" role="switch" id="ef-night"></label>
      </form>
      <p class="hint">Fyll i ditt nätbolags pris per kW och ungefär hur mycket huset drar under de mest belastade timmarna utan elbil (kW). Står priset inte på fakturan finns det i nätbolagets prislista. Beloppen gäller om månadens högsta timme avgör. Räknar ditt nätbolag snittet av tre dygn byter en ny topp ut den lägsta av de tre, och avgiften ökar med en tredjedel av skillnaden. Exempel: var topparna 8, 7 och 6 kW och den nya blir 12 kW ökar snittet från 7 till 9 kW.</p>
      <ul class="cmp-rows" id="ef-rows"></ul>
      <p class="hint">Förenklat exempel: utgår från att huset drar ungefär 1 kW på natten, eller mindre om husets högsta effekt är lägre än så. Räknas snittet av flera dygn kan en laddning över midnatt höja två av dem. Årsbeloppet räknar med samma pris varje månad, men många nätbolag har lägre pris eller ingen avgift på sommaren. Slå bara på halverade nattimmar om det står i ditt nätbolags prislista. I <a href="./">kalkylatorn</a> kan du välja nätbolag under Elavtal.</p>
    </div>

    <h2 id="tips">Så håller du nere effekttopparna</h2>
    <ul>
      <li><strong>Ladda på natten.</strong> Då är resten av huset tyst, och hos vissa nätbolag räknas natten bara till hälften. Det är ofta också då elpriset är lägst – se <a href="./">kalkylatorn</a>.</li>
      <li><strong>Sänk laddeffekten.</strong> En bil som står parkerad hela natten behöver sällan 11 kW. Med 3,7 kW fyller du på en vanlig dags körning på ett par timmar.</li>
      <li><strong>Schemalägg laddningen</strong> i bilen eller laddboxen så att den inte startar direkt när du kommer hem.</li>
      <li><strong>Använd lastbalansering.</strong> Laddboxen sänker då effekten när huset drar mycket. Läs mer i <a href="laddbox.html">guiden om laddbox</a>.</li>
      <li><strong>Sprid ut annan förbrukning.</strong> Undvik att köra disk, tvätt, torktumlare och bastu samtidigt som bilen laddar.</li>
    </ul>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_EFF.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Uppgifterna om regler och nätbolag gäller december 2026 och kan ändras. Kontrollera alltid ditt nätbolags aktuella prislista.</p>
    <p class="cta-row"><a class="btn" href="./">Räkna ut din laddkostnad</a></p>
  </main>`
}));

// ---------- Elavtal för elbilen ----------

const FAQ_AVTAL = [
  ["Lönar sig kvartspris med elbil?",
    "Oftast, om bilen laddar när elen är billig – vanligen på natten. Elbilen är en stor förbrukning som går att flytta i tid, och det är just det kvartspris belönar. Laddar du direkt när du kommer hem på kvällen blir vinsten mindre, och ibland kan kvartspris bli dyrare än månadspris."],
  ["Vad är skillnaden mellan rörligt månadspris och kvartspris?",
    "Med kvartspris betalar du elbörsens pris för varje kvart när du använder elen. Med rörligt månadspris betalar du ett snitt för hela månaden, och då är elpriset detsamma oavsett när på dygnet du laddar."],
  ["Kan jag ha fast pris och ändå tjäna på att ladda på natten?",
    "Elpriset blir detsamma, men nätavgiften kan påverkas. Har ditt nätbolag effektavgift eller tidstariff kan det bli billigare att ladda på natten och med lagom effekt, oavsett elavtal. Med effektavgift sparar du bara om laddningen annars hade höjt någon av de toppar som nätbolaget räknar. Många tar snittet av månadens tre högsta dygn. Då kan avgiften öka även när månadens högsta topp är oförändrad."],
  ["Kan jag byta elavtal när jag vill?",
    "Du kan byta elhandelsbolag fritt. Rörliga avtal har oftast kort uppsägningstid. Bryter du ett fastprisavtal i förtid kan det kosta en brytavgift – kontrollera villkoren först."],
  ["Hur vet jag vilket avtal jag har?",
    "Det står på elhandelsfakturan, ofta som kvartspris, rörligt (månads)pris eller fast pris."]
];

written.push(page({
  file: "elavtal-elbil.html",
  title: `Kvartspris, månadspris eller fast pris för elbilen? | ${NAME}`,
  description: "Vilket elavtal passar när du laddar elbilen hemma? Så skiljer sig kvartspris, rörligt månadspris och fast pris – och när kvartspris lönar sig.",
  active: "guide",
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_AVTAL.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Kvartspris, månadspris eller fast pris för elbilen?</h1>
    <p class="lead">Elbilen blir ofta hushållets största elförbrukare. Vilket elavtal som passar bäst beror mest på en sak: om bilen kan ladda när elen är billig.</p>${updatedLine("elavtal-elbil.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#avtalen">De tre avtalen</a>
      <a href="#kvartspris">När lönar sig kvartspris?</a>
      <a href="#natet">Nätavgiften spelar också roll</a>
      <a href="#rakna">Räkna på ditt avtal</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="avtalen">De tre avtalen</h2>
    <ul>
      <li><strong>Kvartspris</strong>: du betalar elbörsens pris för just den tid du använder elen. Priset ändras varje kvart och är ofta lägst på natten.</li>
      <li><strong>Rörligt månadspris</strong>: du betalar ett snittpris för hela månaden. Elpriset är detsamma oavsett när på dygnet du laddar, men det följer marknaden från månad till månad.</li>
      <li><strong>Fast pris</strong>: samma pris under hela avtalstiden, ofta ett till tre år. Du vet vad elen kostar, men får inte del av billiga perioder.</li>
    </ul>
    <p>Till elpriset kommer energiskatt, moms och nätavgiften till ditt nätbolag. De flesta elhandlare tar också ut ett påslag och en månadsavgift, men det skiljer sig mellan avtalen. Vissa är utan avgift den första tiden, så jämför också vad avtalet kostar när kampanjen är slut.</p>

    <h2 id="kvartspris">När lönar sig kvartspris?</h2>
    <p>Med kvartspris kan du sänka kostnaden genom att ladda under dygnets billigaste timmar. Jämför priset för just de timmarna, och de fasta avgifterna, med ditt nuvarande avtal innan du byter. Ett bra fast pris kan vara billigare. En bil som står parkerad över natten behöver sällan mer än några timmar för att fylla på en dags körning, och det är ofta då priset är som lägst.</p>
    <ul>
      <li><strong>Ladda schemalagt.</strong> Starta laddningen på natten i bilen eller laddboxen i stället för direkt när du kommer hem.</li>
      <li><strong>Skillnaden är störst i södra Sverige.</strong> I SE3 och SE4 varierar priset mer under dygnet än i norr, särskilt på vintern.</li>
      <li><strong>Laddar du alltid på kvällen</strong> kan kvartspris bli dyrare än månadspris, eftersom kvällen ofta hör till dygnets dyraste timmar.</li>
    </ul>
    <p>Har du fast pris eller månadspris i dag kan du se i <a href="./">kalkylatorn</a> vad samma laddning hade kostat med kvartspris de senaste 30 dagarna.</p>

    <h2 id="natet">Nätavgiften spelar också roll</h2>
    <p>Nätavgiften betalar du till nätbolaget där du bor, och den påverkas inte av vilket elavtal du har. Hos vissa nätbolag beror den ändå på <em>när</em> du laddar:</p>
    <ul>
      <li><strong>Effektavgift</strong>: du betalar för dina högsta effekttoppar. Att ladda på natten och med lagom effekt håller nere avgiften. <a href="effektavgift.html">Läs mer om effektavgift →</a></li>
      <li><strong>Tidstariff</strong>: elnätet kostar mer per kWh vissa tider, ofta vardagar dagtid under vintern.</li>
    </ul>
    <p>Har ditt nätbolag något av detta kan det löna sig att ladda på natten även med fast pris eller månadspris.</p>

    <h2 id="rakna">Räkna på ditt avtal</h2>
    <p>Välj ditt elavtal i <a href="./">kalkylatorns</a> inställningar – har du redan valt bil trycker du på <strong>Ändra</strong>. Med månadspris hämtar vi månadens snittpris hittills, och med fast pris skriver du in priset i ditt avtal. Kalkylatorn visar då vad laddningen kostar och vad den hade kostat med kvartspris.</p>
    <p>Vill du se hur priset har varierat över tid finns <a href="elpris-historik.html">elprishistoriken</a>.</p>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_AVTAL.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Allmän information, inte en rekommendation om ett visst elavtal eller elbolag. Kontrollera alltid avtalsvillkoren.</p>
    <p class="cta-row"><a class="btn" href="./">Räkna ut din laddkostnad</a></p>
  </main>`
}));

// ---------- Laddbox ----------

const FAQ_BOX = [
  ["Behöver jag en laddbox för att ladda elbilen hemma?",
    "Det går att ladda i ett vanligt uttag, men det tar lång tid och uttaget belastas hårt i många timmar. En laddbox är byggd för det, laddar snabbare och har skydd som ett vanligt uttag saknar. För regelbunden laddning hemma rekommenderas en laddbox."],
  ["Räcker en 1-fas laddbox?",
    "Kör du ungefär 4–5 mil om dagen räcker oftast 3,7 kW – det fyller på en dags körning på ett par timmar. Kör du längre, har ett stort batteri eller vill hinna ladda under de billigaste timmarna är 11 kW på 3-fas bättre."],
  ["Lönar det sig med 22 kW?",
    "Sällan. De flesta elbilar kan bara ta emot 11 kW eller mindre från en laddbox, och 22 kW kräver ofta en större huvudsäkring. För de flesta villaägare är 11 kW det bästa valet."],
  ["Får jag installera laddboxen själv?",
    "Nej, anlita ett registrerat elinstallationsföretag. Du kan kontrollera företaget i Elsäkerhetsverkets tjänst Kolla elföretaget. Det ska vara registrerat för ”Övriga anläggningar för användning av el”. Skattereduktion för grön teknik är en egen fråga, med egna villkor hos Skatteverket."],
  ["Vad är lastbalansering?",
    "Lastbalansering gör att laddboxen sänker laddeffekten när resten av huset drar mycket ström, så att huvudsäkringen inte löser ut. Det gör det möjligt att ladda med högre effekt utan att uppgradera säkringen, och kan också hjälpa dig att hålla nere en effektavgift."]
];

written.push(page({
  file: "laddbox.html",
  title: `Laddbox – Vilken ska jag välja och vad kostar det? | ${NAME}`,
  description: "Guide till laddbox för elbil: rätt effekt, 1-fas eller 3-fas, vad laddbox och installation kostar, skattereduktion för grön teknik och smarta funktioner.",
  active: "guide",
  scripts: `\n  <script src="${ver("cars.js")}"></script>\n  <script src="${ver("bilsok.js")}"></script>\n  <script src="${ver("laddbox.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_BOX.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap prose">
    <h1>Laddbox – vilken ska du välja?</h1>
    <p class="lead">En laddbox gör det snabbare, säkrare och billigare att ladda elbilen hemma. Här går vi igenom vilken effekt du behöver, vad det kostar och vad du ska tänka på.</p>${updatedLine("laddbox.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#varfor">Varför laddbox?</a>
      <a href="#effekt">Rätt effekt</a>
      <a href="#laddtid">Laddtid för din bil</a>
      <a href="#kostnad">Vad kostar det?</a>
      <a href="#skattereduktion">Skattereduktion</a>
      <a href="#smart">Smarta funktioner</a>
      <a href="#checklista">Checklista</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="varfor">Varför laddbox i stället för vanligt uttag?</h2>
    <ul>
      <li><strong>Säkrare.</strong> Ett vanligt uttag är inte byggt för att leverera hög ström i många timmar. En laddbox har rätt skydd och kopplas in med en fast installation.</li>
      <li><strong>Snabbare.</strong> 11 kW laddar ungefär fem gånger snabbare än ett vanligt uttag på 2,3 kW.</li>
      <li><strong>Billigare.</strong> Med högre effekt hinner du ladda under nattens billigaste timmar, och laddförlusterna blir oftast lägre.</li>
      <li><strong>Smartare.</strong> De flesta laddboxar kan schemaläggas, styras efter kvartspriset och balansera mot husets övriga förbrukning.</li>
    </ul>

    <h2 id="effekt">Vilken effekt behöver du?</h2>
    <div class="table-scroll">
      <table class="price-table lb-table">
        <thead><tr><th>Typ</th><th>Effekt</th><th>Passar för</th></tr></thead>
        <tbody>
          <tr><td>1-fas 16 A</td><td>3,7 kW</td><td>Kortare pendling, mindre batteri</td></tr>
          <tr><td>1-fas 32 A</td><td>7,4 kW</td><td>För bilar som bara laddar på en fas</td></tr>
          <tr><td>3-fas 16 A</td><td>11 kW</td><td>Det vanligaste valet i villa</td></tr>
          <tr><td>3-fas 32 A</td><td>22 kW</td><td>Sällan nödvändigt – få bilar klarar det. Ger en bil som laddar på en fas upp till 7,4 kW</td></tr>
        </tbody>
      </table>
    </div>
    <p>Två saker begränsar vilken effekt du faktiskt kan använda: <strong>bilens inbyggda laddare</strong> (många elbilar klarar max 11 kW) och <strong>husets huvudsäkring</strong>. Med en huvudsäkring på 16 eller 20 A kan det behövas lastbalansering eller en lägre effekt. Elinstallatören hjälper dig att räkna på det.</p>

    <h2 id="laddtid">Laddtid för din bil</h2>
    <div class="card lb-calc">
      <label class="label" for="lb-car">Välj bil</label>
      <select id="lb-car"></select>
      ${pickBox("lb-pick", "så visas laddtiden med olika laddboxar.")}
      <div class="table-scroll" data-needs-car>
        <table class="price-table lb-table lb-times">
          <thead><tr><th>Laddning</th><th>20–80 %</th><th>4 mil/dag</th></tr></thead>
          <tbody id="lb-rows"></tbody>
        </table>
      </div>
      <p class="hint" id="lb-note" data-needs-car></p>
    </div>

    <h2 id="kostnad">Vad kostar en laddbox?</h2>
    <p>Priset beror på laddbox, avståndet från elcentralen och hur kabeln ska dras. Som en grov riktlinje:</p>
    <ul>
      <li><strong>Laddbox:</strong> ofta runt 5 000–15 000 kronor beroende på effekt och funktioner.</li>
      <li><strong>Installation:</strong> ofta runt 5 000–15 000 kronor, mer om det krävs lång kabeldragning, grävning eller ändringar i elcentralen.</li>
    </ul>
    <p><strong>Kontrollera företaget först.</strong> Den som installerar laddboxen ska arbeta för ett registrerat elinstallationsföretag. Sök upp företaget i Elsäkerhetsverkets tjänst <a href="https://www.elsakerhetsverket.se/kollaelforetaget" rel="noopener" target="_blank">Kolla elföretaget</a> och se att det är registrerat för &rdquo;Övriga anläggningar för användning av el&rdquo;.</p>
    <p>Begär gärna offert från flera företag och fråga vad som ingår – till exempel jordfelsbrytare, kabeldragning och anmälan till nätbolaget.</p>

    ${adBox("laddbox", "Jämför laddboxar och installation", "Få priser på laddbox inklusive installation från flera leverantörer.")}

    <h2 id="tesla">Vad kostar det att ladda i en Tesla-laddbox?</h2>
    <p>Lika mycket som i vilken laddbox hemma som helst. Det är elpriset, nätavgiften och skatten som avgör, inte märket på laddboxen. Laddar du en bil med 75 kWh batteri från 20 till 80 procent går det åt ungefär 50 kWh, och det kostar cirka 100 kronor om elen kostar 2 kr per kWh med allt inräknat. Räkna på din bil och dagens elpris i <a href="./">kalkylatorn</a>. Teslas snabbladdare, Supercharger, har egna priser.</p>
    <h3>Vad kostar själva laddboxen?</h3>
    <p>Teslas laddbox Wall Connector kostade <strong>6 400 kronor</strong> utan installation i Teslas svenska butik i november 2026, men var då slut. Till det kommer installationen, som för de flesta laddboxar kostar runt 5 000–15 000 kronor före skattereduktion.</p>
    <p><strong>Vänta med att köpa den tredje generationen (Gen 3).</strong> Från den 1 januari 2027 finns ett EU-krav på att nya fasta laddboxar ska klara standarden ISO 15118-20. Enligt uppgifter från Tesla till installatörer uppfyller Gen 3 inte kravet och får därför inte nyinstalleras, inte ens om den köptes före årsskiftet. En efterträdare väntas under 2027, men pris och datum är inte kända.</p>
    <ul>
      <li><strong>Har du redan en installerad?</strong> Då kan du fortsätta använda den som vanligt.</li>
      <li><strong>Måste en Tesla ha Teslas laddbox?</strong> Nej, Teslas bilar laddar med Typ 2 i Europa och fungerar med andra laddboxar. Wall Connector fungerar också med de flesta andra elbilar.</li>
      <li><strong>Köper du ett annat märke?</strong> Kravet gäller även då. Be installatören bekräfta skriftligt att laddboxen klarar just ISO 15118-20. Det räcker inte att det står ISO 15118.</li>
    </ul>
    <p>Uppgifterna är sammanställda i januari 2027, till stor del från installatörer och återförsäljare. Kontrollera vad som gäller hos <a href="https://www.tesla.com/sv_se/support/charging/wall-connector" rel="noopener" target="_blank">Tesla</a> och din installatör innan du beställer. Kravet finns i <a href="https://eur-lex.europa.eu/eli/reg_del/2025/656/oj" rel="noopener" target="_blank">EU-förordning 2025/656</a>.</p>

    <h2 id="skattereduktion">Skattereduktion för grön teknik</h2>
    <p>Installerar du en laddbox i din bostad kan du få skattereduktion för grön teknik. Avdraget är 50 procent av kostnaden för arbete och material, upp till 50 000 kronor per person och år. Avdraget görs oftast direkt på fakturan av installatören, på samma sätt som rot-avdraget. Skattereduktionen gäller själva laddpunkten med kabeldragning, men inte en ny eller utökad elcentral. Köper du laddboxen själv från någon annan än installatören gäller den bara arbetet. Resor räknas inte in, och inte heller lösa laddkablar.</p>
    <p>Uppgifterna är kontrollerade i december 2026. Regler och nivåer kan ändras, så se Skatteverkets lista över <a href="https://www.skatteverket.se/privat/fastigheterochbostad/gronteknik/godkandaarbetengronteknik.4.676f4884175c97df419290e.html" rel="noopener" target="_blank">godkända arbeten</a> innan du beställer.</p>

    <h2 id="smart">Smarta funktioner som sparar pengar</h2>
    <ul>
      <li><strong>Schemaläggning:</strong> starta laddningen när elen är billig, till exempel på natten.</li>
      <li><strong>Kvartsprisstyrning:</strong> vissa laddboxar och appar väljer automatiskt de billigaste timmarna. Det lönar sig om du har ett kvartsprisavtal.</li>
      <li><strong>Lastbalansering:</strong> sänker effekten när huset drar mycket ström, så att säkringen inte löser ut och en eventuell <a href="effektavgift.html">effektavgift</a> hålls nere.</li>
      <li><strong>App och statistik:</strong> se hur mycket du laddat och vad det kostat.</li>
    </ul>
    <p>Vill du se när det är billigast att ladda idag? Använd <a href="./">kalkylatorn</a> eller se <a href="elpris-imorgon.html">elpriset imorgon</a>.</p>

    <h2 id="checklista">Checklista innan du köper</h2>
    <ol class="steps">
      <li>Hur mycket kör du per dag, och hur stort är bilens batteri?</li>
      <li>Vilken effekt klarar bilens inbyggda laddare?</li>
      <li>Vilken huvudsäkring har huset – behövs lastbalansering?</li>
      <li>Fast kabel eller uttag (Typ 2)? Fast kabel är smidigt, uttag passar flera bilar.</li>
      <li>Vill du kunna styra laddningen efter kvartspriset?</li>
      <li>Bor du i bostadsrätt? Prata med föreningen innan du gör något – läs <a href="ladda-bostadsratt.html">guiden om laddning i bostadsrätt</a>.</li>
      <li>Begär offert från flera elinstallationsföretag, och kontrollera dem i <a href="https://www.elsakerhetsverket.se/kollaelforetaget" rel="noopener" target="_blank">Kolla elföretaget</a>. De ska vara registrerade för &rdquo;Övriga anläggningar för användning av el&rdquo;.</li>
    </ol>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ_BOX.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="hint">Uppgifterna är allmänna riktlinjer, inte råd för just din installation. Priser är ungefärliga och varierar.</p>
    <p class="cta-row"><a class="btn" href="./">Räkna ut din laddkostnad</a></p>
  </main>`
}));

// ---------- Guide ----------

const FAQ = [
  ["Vad kostar det att ladda en elbil hemma?",
    "Det beror på hur mycket du laddar och vad elen kostar. Ett exempel: laddar du en bil med 75 kWh batteri från 20 till 80 procent går det åt ungefär 50 kWh från elnätet, inklusive laddförluster. Betalar du totalt 2 kr per kWh inklusive nätavgift, skatt och moms blir det cirka 100 kronor. Med kalkylatorn på startsidan kan du räkna med dagens priser."],
  ["Hur lång tid tar det att ladda en elbil?",
    "Dela energin du behöver med laddeffekten. 50 kWh från elnätet (ungefär 20 till 80 procent i en bil med 75 kWh batteri) tar ungefär 4,5 timmar med en laddbox på 11 kW, knappt 7 timmar med 7,4 kW och runt 22 timmar från ett vanligt uttag på 2,3 kW."],
  ["Är det alltid billigast att ladda på natten?",
    "Ofta, men inte alltid. Blåsiga dagar eller soliga mitt på dagen kan priset vara lägre än på natten. Därför är det bra att titta på dagens faktiska priser innan du bestämmer när du ska ladda."],
  ["När kommer morgondagens elpriser?",
    "Spotpriserna för nästa dygn publiceras vanligtvis strax efter kl. 13. Efter det kan du se och planera för nattens och morgondagens billigaste timmar."],
  ["Vad kostar det att köra en mil med elbil?",
    "Multiplicera bilens förbrukning med vad elen kostar totalt. En elbil som drar 1,8 kWh per mil kostar ungefär 4 kr per mil om elen kostar 2 kr per kWh inklusive nätavgift, skatt och moms, räknat med cirka 10 procent laddförluster. En bensinbil som drar 0,65 liter per mil kostar cirka 12 kr per mil med ett literpris på 18,30 kronor. Jämför mer på sidan Elbil eller bensinbil."],
  ["Hur mycket försvinner i laddförluster?",
    "En del av energin blir värme i laddaren och batteriet. Räkna med ungefär 5–15 procent, och mer vid låg laddeffekt från ett vanligt uttag eller i kyla."]
];

written.push(page({
  file: "guide.html",
  title: "Ladda elbilen billigare hemma – elavtal och laddtider",
  description: "Så väljer du elavtal, schemalägger laddningen och undviker dyra effekttoppar. Se hur laddbox och laddförluster påverkar kostnaden hemma.",
  active: "guide",
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map(([q, a]) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a }
    }))
  },
  body: `  <main class="wrap prose">
    <h1>Så laddar du elbilen billigast</h1>
    <p class="lead">Samma laddning kan kosta flera gånger mer vid fel tidpunkt. Med några enkla vanor kan du sänka kostnaden rejält – utan att köra mindre.</p>${updatedLine("guide.html")}

    <nav class="toc" aria-label="Innehåll">
      <a href="#ratt-tid">Ladda vid rätt tid</a>
      <a href="#elavtal">Välj rätt elavtal</a>
      <a href="#schemalagg">Schemalägg laddningen</a>
      <a href="#laddbox">Laddbox eller uttag</a>
      <a href="#laddniva">Rätt laddnivå</a>
      <a href="#effektavgift">Håll koll på effekten</a>
      <a href="#fler-guider">Fler guider</a>
      <a href="#fragor">Vanliga frågor</a>
    </nav>

    <h2 id="ratt-tid">1. Ladda när elen är billig</h2>
    <p>Elpriset på elbörsen sätts för varje kvart och kan skilja mycket under ett dygn. Ofta är elen billigast på natten när förbrukningen är låg, och dyrast på morgonen och tidig kväll. Blåsiga eller soliga dagar kan det också vara billigt mitt på dagen. <a href="nar-ar-elen-billigast.html">Se elpriset timme för timme under 2026 →</a></p>
    <p>En elbil står oftast parkerad många timmar i sträck, så du kan nästan alltid välja de billigaste timmarna. <a href="./">Kalkylatorn</a> visar vilket laddfönster som är billigast idag och i natt.</p>

    <h2 id="elavtal">2. Välj ett elavtal som följer priset</h2>
    <p>För att tjäna på billiga timmar behöver du ett elavtal där du betalar det faktiska priset när du använder elen – ett så kallat kvartsprisavtal. Med ett vanligt rörligt avtal betalar du i stället ett snittpris för hela månaden, och med fast pris samma pris hela tiden. Då är själva elpriset detsamma oavsett när på dygnet du laddar. Nätavgiften kan ändå skilja, om ditt nätbolag har <a href="effektavgift.html">effektavgift</a> eller tidstariff.</p>
    <p>Kör du mycket och kan ladda på natten är ett kvartsprisavtal ofta det billigaste alternativet. Jämför avtalens påslag och månadsavgifter innan du byter. I <a href="./#compare-card">kalkylatorn</a> kan du räkna på om kvartspris lönar sig för dig jämfört med ditt nuvarande pris. <a href="elavtal-elbil.html">Läs mer om att välja elavtal →</a></p>

    ${ad("Hitta ett billigare elavtal", "Jämför elavtal med kvartspris och se vad du kan spara.")}

    <h2 id="schemalagg">3. Schemalägg laddningen</h2>
    <p>Du behöver inte gå ut och koppla in bilen mitt i natten. De flesta elbilar och laddboxar låter dig ställa in när laddningen ska starta eller vara klar. Vissa elbolag och laddboxar erbjuder också smart laddning som automatiskt väljer de billigaste timmarna.</p>

    <h2 id="laddbox">4. Laddbox eller vanligt uttag?</h2>
    <p>Ett vanligt eluttag ger runt 2,3 kW, vilket betyder lång laddtid och ofta högre laddförluster. Vanliga uttag är inte heller gjorda för hög belastning under många timmar. En fast installerad laddbox är säkrare, laddar snabbare och gör det lättare att hinna ladda under de billigaste timmarna.</p>
    <p>Installation av laddbox kan ge skattereduktion för grön teknik. Kontrollera aktuella regler och belopp hos Skatteverket innan du beställer.</p>
    <p><a href="laddbox.html">Läs mer: så väljer du rätt laddbox →</a></p>

    <h2 id="laddniva">5. Ladda till rätt nivå</h2>
    <p>Till vardags räcker det oftast att ladda till ungefär 80 procent, vilket är skonsamt för många batterier. Ladda till 100 procent inför längre resor. Vissa bilar med LFP-batteri ska enligt tillverkaren laddas fullt regelbundet – följ instruktionerna för din bil.</p>
    <p>Kom också ihåg laddförlusterna: räkna med att 5–15 procent mer el går åt än det som hamnar i batteriet. <a href="vad-kostar-det-att-ladda-elbil.html#laddforluster">Läs mer om laddförluster →</a></p>

    <h2 id="effektavgift">6. Håll koll på effektavgiften</h2>
    <p>Vissa nätbolag tar betalt efter dina högsta effekttoppar, så kallad effektavgift. Laddar du med hög effekt samtidigt som spisen, tvättmaskinen och värmen är igång kan nätavgiften bli dyrare. Ladda hellre på natten, eller sänk laddeffekten om du har effektavgift. Alla nätbolag har inte effektavgift. <a href="effektavgift.html">Läs mer och räkna på effektavgiften →</a></p>

    <h2 id="fler-guider">Fler guider</h2>
    <ul class="guide-list">
      <li><a href="vad-kostar-det-att-ladda-elbil.html">Vad kostar det att ladda en elbil?</a></li>
      <li><a href="nar-ar-elen-billigast.html">När är elen billigast?</a></li>
      <li><a href="laddbox.html">Laddbox – vilken ska du välja?</a></li>
      <li><a href="elavtal-elbil.html">Kvartspris, månadspris eller fast pris?</a></li>
      <li><a href="effektavgift.html">Effektavgift och elbil</a></li>
      <li><a href="ladda-bostadsratt.html">Ladda elbil i bostadsrätt</a></li>
      <li><a href="elbil-vinter.html">Elbil på vintern</a></li>
      <li><a href="snabbladdning.html">Vad kostar snabbladdning?</a></li>
      <li><a href="elbil-eller-bensinbil.html">Elbil eller bensinbil?</a></li>
    </ul>

    <h2 id="fragor">Vanliga frågor</h2>
    ${FAQ.map(([q, a]) => `<details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n    ")}

    <p class="cta-row"><a class="btn" href="./">Räkna ut din laddkostnad</a></p>
  </main>`
}));

// ---------- Om sajten ----------

written.push(page({
  file: "om.html",
  title: `Om sajten – ${NAME}`,
  description: `Om ${NAME}: hur beräkningarna går till, var elpriserna kommer ifrån och hur sajten finansieras.`,
  active: "om",
  body: `  <main class="wrap prose">
    <h1>Om ${NAME}</h1>
    <p class="lead">${NAME} är ett gratis verktyg som hjälper dig att ladda elbilen när elen är som billigast.</p>

    <h2>Så fungerar det</h2>
    <p>Varje dag hämtar sajten dagens spotpriser för ditt elområde (SE1–SE4) och, när de har publicerats runt kl. 13, även morgondagens priser. Utifrån bilens batteristorlek, laddnivåerna du väljer och laddeffekten räknar ${NAME} ut hur mycket energi som behövs, vad det kostar att börja ladda direkt och vilket sammanhängande laddfönster som blir billigast. Finns morgondagens priser kan det vara imorgon, även på kvällen, och dagen står alltid vid tiden. Har du månadspris eller fast pris i stället för kvartspris kan du välja det, så räknar kalkylatorn med ditt pris och visar vad samma laddning hade kostat med kvartspris.</p>
    <p>Elpriserna sätts numera per kvart. ${NAME} räknar med kvartspriserna. Laddningen får börja när en kvart börjar, eller så att den slutar när en kvart slutar om det sparar minst 10 öre.</p>

    <h2>Var kommer elpriserna ifrån?</h2>
    <p>Priserna hämtas från <a href="https://www.elprisetjustnu.se" rel="noopener" target="_blank">Elpriset just nu.se</a>, som i sin tur hämtar dem från den europeiska transparensplattformen ENTSO-E. Det är spotpriser utan moms, nätavgift, energiskatt och elhandlarens påslag. Kalkylatorn räknar kostnaden med moms och ett förvalt belopp på 80 öre/kWh för nätavgift, energiskatt och påslag. Väljer du ditt elnätsbolag räknar den med bolagets nätavgift. Under &rdquo;Elavtal och elnät&rdquo; i inställningarna kan du också skriva in beloppet från din elräkning.</p>

    <h2>Hur exakt är det?</h2>
    <p>Beräkningarna är uppskattningar. Bilarnas förbrukning är ungefärliga värden för blandad körning, räknade från batteriet. De innehåller inte laddförluster (det gör tillverkarnas WLTP-värden), så förlusterna läggs på en gång, inte två. Batteristorlekarna är ungefärliga, laddförlusterna varierar och bilen laddar ofta långsammare när batteriet närmar sig fullt. Se resultatet som en vägledning, inte som en exakt kostnad.</p>

${HAS_ADS ? `    <h2 id="annonslankar">Annonslänkar och provision</h2>
    <p>${NAME} är gratis att använda. För att täcka kostnaderna innehåller sajten annonslänkar, till exempel till tjänster där du kan jämföra elavtal. Om du klickar på en sådan länk och tecknar ett avtal kan ${NAME} få provision från företaget. Det kostar inget extra för dig.</p>
    <p>Annonslänkar är alltid märkta med <strong>&rdquo;Annonslänk&rdquo;</strong>. Provisionen påverkar inte hur elpriserna eller laddkostnaderna räknas ut.</p>

` : ""}    <h2 id="integritet">Integritet</h2>
    <p>Ansvarig för ${NAME} och för hur personuppgifter behandlas här är <strong>Alfred Nobelius</strong>. Mejla <a href="mailto:info@elladda.nu">info@elladda.nu</a> om du har frågor. Använder du iPhone-appen finns det som gäller där under <a href="#integritet-appen">Integritet i iPhone-appen</a>.</p>
    <p>${NAME} har inga konton och använder inga spårningscookies. Dina val (till exempel elområde, bilar, laddnivåer, körsträcka, elavtal, priser du fyllt i, ljust eller mörkt läge och att du har sett att bilen går att svepa) sparas bara lokalt i din webbläsare så att de finns kvar nästa gång du besöker sajten. De skickas inte till oss, används inte för statistik eller reklam och ligger kvar tills du tar bort dem här nedanför eller rensar webbläsaren.</p>
    <p><button type="button" class="btn btn-secondary" id="clear-settings">Ta bort mina sparade val</button></p>
    <p>För att se hur många som besöker sajten används <a href="https://www.goatcounter.com" rel="noopener" target="_blank">GoatCounter</a>, en integritetsvänlig besöksstatistik. Den sätter inga cookies, sparar inga IP-adresser och kan inte användas för att följa dig mellan webbplatser. Vi ser bara sammanställd statistik, till exempel vilka sidor som besöks, från vilket land, hur ofta kalkylatorn och kartan används och hur långt besökarna kommer i kalkylatorn. Vilken bil eller plats du väljer skickas inte med.</p>
    <p>Elpriserna hämtas direkt av din webbläsare från Elpriset just nu.se. Precis som vid alla besök på en webbplats ser deras server och GoatCounters server din IP-adress när din webbläsare kontaktar dem. ${NAME} har ingen egen server. Sajten ligger hos <a href="https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection" rel="noopener" target="_blank">GitHub Pages</a>, som loggar besökarens IP-adress av säkerhetsskäl.</p>
    <p>Mejlar du används din e-postadress och det du skriver bara för att svara dig och rätta fel. Du kan när som helst be att få veta vilka uppgifter som finns om dig, få dem rättade eller raderade eller invända mot hur de används. Är du inte nöjd kan du klaga hos <a href="https://www.imy.se" rel="noopener" target="_blank">Integritetsskyddsmyndigheten</a>.</p>
    <p>Kartan över elområdena bygger på fri kartdata från <a href="https://www.naturalearthdata.com" rel="noopener" target="_blank">Natural Earth</a>, med gränserna för elområdena från <a href="https://github.com/EnergieID/entsoe-py" rel="noopener" target="_blank">entsoe-py</a> (<a href="scripts/elomraden-LICENSE.txt">MIT-licens</a>). Gränserna är förenklade.</p>
    <p>På <a href="laddstationer.html">kartan över laddstationer</a> visas kartan av Apple Kartor. Går den inte att ladda visas i stället en karta från <a href="https://openfreemap.org" rel="noopener" target="_blank">OpenFreeMap</a> (© <a href="https://openmaptiles.org" rel="noopener" target="_blank">OpenMapTiles</a>, kartdata från OpenStreetMap). Laddstationerna kommer från OpenStreetMap: <a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">© OpenStreetMap contributors</a>, licens <a href="https://opendatacommons.org/licenses/odbl/1-0/" rel="noopener" target="_blank">ODbL</a>. Uttaget som sidan använder, där bara stationer i Sverige och de viktigaste uppgifterna är med, finns <a href="data/laddstationer.json">här som fil</a> under samma licens.</p>
    <p>Väljer du att visa din position räknas avstånden ut i din webbläsare, och den exakta positionen skickas inte vidare. Kartbilderna för området du tittar på hämtas däremot från Apple, eller från OpenFreeMap när Apples karta inte går att ladda. De kan därför se ungefär var på kartan du är. Söker du på en ort skickas söktexten till OpenStreetMaps ortsökning (Nominatim) när du trycker på Sök. Skriv en ort eller en allmän plats, inte din hemadress.</p>
    <p>Trycker du på <strong>Hitta elområde och temperatur</strong> i kalkylatorn jämförs din position med gränserna för elområdena i din webbläsare. Samtidigt hämtas temperaturen där du är, och då skickas positionen, avrundad till ungefär en kilometer, till SMHI. Positionen sparas inte, bara elområdet och temperaturen.</p>
    <p>Elområdet och temperaturen sparas i din webbläsare. Har du redan tillåtit platsåtkomst uppdateras elområdet från din plats varje gång du öppnar eller laddar om kalkylatorn, och temperaturen om den är äldre än tio minuter. Då skickas den avrundade positionen till SMHI på nytt. Väderdata: <a href="https://www.smhi.se/data" rel="noopener" target="_blank">SMHI</a>, licens <a href="https://creativecommons.org/licenses/by/4.0/deed.sv" rel="noopener" target="_blank">CC BY 4.0</a>. Temperaturen är avrundad till hela grader.</p>

    <h2 id="integritet-appen">Integritet i iPhone-appen</h2>
    <p>Ansvarig för appen Elladda är också <strong>Alfred Nobelius</strong>, <a href="mailto:info@elladda.nu">info@elladda.nu</a>. Appen har inga konton, ingen reklam och ingen egen besöksstatistik, och den spårar dig inte.</p>
    <p><strong>Det som sparas i telefonen.</strong> Dina val, till exempel bil, elområde, elnätsbolag, uppgifter om huset och laddningarna du följer eller lägger till, sparas i telefonen och skickas inte till oss. De kan följa med i din egen säkerhetskopia av telefonen. Tar du bort appen försvinner de från telefonen.</p>
    <p><strong>Din plats</strong> används bara om du tillåter det. Elområdet och avstånden till laddstationer räknas ut i telefonen. För att hämta temperaturen skickas positionen, avrundad till ungefär en kilometer, till SMHI. Har du valt att följa din plats uppdateras elområdet och temperaturen när du använder appen. Elområdet och temperaturen sparas, men inte positionen. Du kan välja elområde själv i stället, och när som helst stänga av platsen i telefonens inställningar.</p>
    <p><strong>Kartan</strong> kommer från Apple, som får veta vilket område du tittar på och vad du söker efter. För det gäller <a href="https://www.apple.com/legal/privacy/" rel="noopener" target="_blank">Apples integritetspolicy</a>.</p>
    <p><strong>Det som hämtas.</strong> Elpriserna hämtas från Elpriset just nu.se. Prishistoriken och listan över laddstationer hämtas från Elladda.nu, som ligger hos GitHub Pages. De och SMHI ser din IP-adress när telefonen kontaktar dem. Vilken bil du har och dina övriga val skickas inte med.</p>
    <p><strong>Notiser</strong> skapas av telefonen själv och skickas bara om du har slagit på dem. Har du slagit på kvällsnotisen kan appen hämta elpriser i bakgrunden. Då används inte din plats.</p>
    <p><strong>Guiderna</strong> och andra sidor från Elladda.nu som du öppnar i appen är vanliga webbsidor. För dem gäller det som står under <a href="#integritet">Integritet</a> ovanför, även besöksstatistiken.</p>

    <h2 id="kontakt">Kontakt</h2>
    <p>Bakom ${NAME} står Alfred Nobelius.</p>
    <p>Har du frågor, hittat ett fel eller saknar en bil? Mejla <a href="mailto:info@elladda.nu">info@elladda.nu</a>.</p>

    <h2>Ansvar</h2>
    <p>Innehållet på ${NAME} är allmän information och uppskattningar, inte ekonomisk, juridisk eller skattemässig rådgivning. Vi gör vårt bästa för att uppgifterna ska stämma, men kan inte garantera att elpriser, bildata, regler eller beräkningar alltid är korrekta eller aktuella. Kontrollera viktiga beslut med ditt elbolag, ditt nätbolag, din elinstallatör eller berörd myndighet.</p>
    <p>Bilmärken och modellnamn används bara för att beskriva bilarna. ${NAME} har inget samarbete med biltillverkarna. Batteristorlek och förbrukning är ungefärliga uppgifter sammanställda från offentliga källor. Bilregistret bygger på versioner som sålts i Europa. Alla har inte sålts officiellt i Sverige. Det står vid de bilar där vi har kunnat bekräfta det. Enstaka versioner för andra marknader kan saknas. Hittar du inte din bil kan du välja Annan bil i kalkylatorn och fylla i batteriet själv.</p>
    <p class="cta-row"><a class="btn" href="./">Till laddkalkylatorn</a></p>
  </main>
  <script>
    document.getElementById("clear-settings").addEventListener("click", function () {
      try { localStorage.removeItem("voltladd-settings-v1"); localStorage.removeItem("voltladd-theme"); localStorage.removeItem("voltladd-area-vat"); localStorage.removeItem("elladda-svep"); } catch (e) {}
      this.textContent = "Dina sparade val är borttagna";
      this.disabled = true;
    });
  </script>`
}));

// ---------- Laddstationer – karta ----------

const FAQ_KARTA = [
  ["Var kommer uppgifterna om laddstationerna från?",
    "Från OpenStreetMap, en öppen karta som uppdateras av frivilliga. Elladda.nu hämtar uppgifterna en gång i veckan. Kartan visar ett urval: alla laddstationer finns inte med, och uppgifter om uttag och effekt kan vara ofullständiga. Hittar du ingen laddare på en ort kan du också titta i operatörernas appar."],
  ["Visar kartan om laddaren är ledig?",
    "Nej. Kartan visar var laddstationerna finns, inte om de är lediga eller fungerar just nu. Det ser du i operatörens app, till exempel den du betalar med."],
  ["Vad är skillnaden mellan snabbladdare och vanlig laddare?",
    "Snabbladdare laddar med likström (DC), ofta 50–350 kW, och används mest på resan. Vanliga laddare (Typ 2) laddar med växelström, oftast 11–22 kW, och passar när bilen står parkerad en längre stund."],
  ["Sparar Elladda.nu min position?",
    "Nej. Avstånden till laddstationerna räknas ut direkt i din webbläsare. Väljer du att räkna med temperaturen där du är, eller att hitta ditt elområde, skickas en avrundad position till SMHI, men den sparas inte."]
];

// Nyckel till Apple Kartor (MapKit JS). Den är gjord för att synas i sidans kod och gäller bara på www.elladda.nu,
// utan slutdatum. Den hanteras på https://developer.apple.com/account/resources/services/maps-tokens
const APPLE_KARTA = "eyJraWQiOiJLUzJHN1QzVllTIiwidHlwIjoiSldUIiwiYWxnIjoiRVMyNTYifQ.eyJpc3MiOiJKOENZOEw2SDZSIiwiaWF0IjoxNzk4NTkxOTk1LCJvcmlnaW4iOiJ3d3cuZWxsYWRkYS5udSIsInNjb3BlIjoibWFwa2l0X2pzIn0.a95X5l1fAfra4ly2QP6LJvpJWkYq3L9psUM-nb8J3JMCQ27nwb-Rf0HcnAULYJyEJWmRhjfTKYAE_k0Rd2R0Ig";

written.push(page({
  file: "laddstationer.html",
  title: `Laddstationer nära dig – Karta över laddare för elbil | ${NAME}`,
  description: "Hitta närmaste laddstation för elbilen på kartan. Se snabbladdare och vanliga laddare nära dig eller på en ort, med uttag, effekt och vägbeskrivning.",
  active: "karta",
  // Apple Kartor och reservkartan (MapLibre) laddas av laddstationer.js först när kartan behövs.
  scripts: `\n  <script src="${ver("laddstationer.js")}"></script>`,
  jsonld: {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_KARTA.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }))
  },
  body: `  <main class="wrap">
    <section class="intro">
      <h1>Laddstationer nära dig</h1>
      <p class="lead">Sök på en ort eller se laddarna runt dig.</p>
    </section>

    <div class="ls-tools">
      <form id="ls-search" class="ls-search" role="search">
        <label for="ls-place" class="visually-hidden">Sök ort eller plats</label>
        <svg class="ls-search-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m20 20-3.6-3.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
        <input id="ls-place" type="search" placeholder="Ort eller plats" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="btn">Sök</button>
      </form>
      <div class="ls-chips">
        <button type="button" class="ls-chip" id="ls-locate">Nära mig</button>
        <label class="ls-chip"><input type="checkbox" role="switch" id="ls-fast" class="visually-hidden">Bara snabbladdare</label>
      </div>
    </div>

    <section class="card ls-card" aria-label="Karta över laddstationer">
      <div class="ls-map-wrap">
        <div id="ls-map" class="ls-map ls-map-off" data-apple="${APPLE_KARTA}" data-lib="${ver("vendor/maplibre/maplibre-gl.js")}" data-css="${ver("vendor/maplibre/maplibre-gl.css")}">Laddar kartan …</div>
        <button type="button" class="ls-chip ls-here" id="ls-here" hidden>Visa närmaste här</button>
      </div>
      <div class="ls-under">
        <p class="ls-status" id="ls-status" role="status" aria-live="polite">Sök på en ort eller tryck på Nära mig.</p>
        <ul class="ls-legend" aria-label="Förklaring till kartan">
          <li><span class="ls-dot fast" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M13.9 1.5 5 13.6h5.9L9.6 22.5 19 9.9h-6.1z" fill="currentColor"/></svg></span>Snabbladdare</li>
          <li><span class="ls-dot" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M13.9 1.5 5 13.6h5.9L9.6 22.5 19 9.9h-6.1z" fill="currentColor"/></svg></span>Vanlig laddare</li>
        </ul>
        <p class="ls-source"><a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">© OpenStreetMap contributors</a><a href="#fragor">Om uppgifterna</a></p>
      </div>
    </section>

    <section class="card" id="ls-results" hidden>
      <h2>Närmaste laddstationer</h2>
      <ol class="ls-list" id="ls-list"></ol>
      <button type="button" class="btn btn-secondary ls-more" id="ls-more" hidden>Visa fler</button>
      <p class="ls-source">Laddstationer: <a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">© OpenStreetMap contributors</a></p>
    </section>

    <section class="card prose">
      <h2>Ladda billigare</h2>
      <p>Snabbladdning kostar ofta flera gånger mer än att ladda hemma. Läs <a href="snabbladdning.html">vad snabbladdning kostar</a> och när ett abonnemang lönar sig, eller räkna ut <a href="./">vad det kostar att ladda hemma</a> med dagens elpris.</p>
      <h2 id="fragor">Vanliga frågor</h2>
${FAQ_KARTA.map(([q, a]) => `      <details class="faq"><summary>${q}</summary><p>${a}</p></details>`).join("\n")}
    </section>
  </main>`
}));

// ---------- 404 ----------

page({
  file: "404.html",
  abs: true,
  title: `Sidan hittades inte – ${NAME}`,
  description: "Sidan du letar efter finns inte.",
  active: "",
  // /bilar/ ska leda till /bilar. GitHub Pages svarar annars 404 på adresser med snedstreck på slutet.
  body: `  <script>
    if (/.\\/+$/.test(location.pathname)) location.replace(location.pathname.replace(/\\/+$/, "").replace(/^\\/+/, "/") + location.search + location.hash);
  </script>
  <main class="wrap prose notfound">
    <p class="big404" aria-hidden="true">404</p>
    <h1>Sidan hittades inte</h1>
    <p class="lead">Sidan kan ha flyttats eller tagits bort. Men elpriset för idag hittar du här:</p>
    <p class="cta-row"><a class="btn" href="/">Till laddkalkylatorn</a></p>
    <p><a href="/elpris-se1.html">SE1</a> · <a href="/elpris-se2.html">SE2</a> · <a href="/elpris-se3.html">SE3</a> · <a href="/elpris-se4.html">SE4</a> · <a href="/guide.html">Guide</a></p>
  </main>`
});

// ---------- sitemap.xml ----------
// lastmod = dagen då sidans innehåll senast ändrades (sparas i scripts/sidor-datum.json).
const DATES_FILE = path.join(ROOT, "scripts", "sidor-datum.json");
const oldDates = fs.existsSync(DATES_FILE) ? JSON.parse(fs.readFileSync(DATES_FILE, "utf8")) : {};
const newDates = {};
for (const f of written) {
  const o = oldDates[f];
  newDates[f] = o && o.hash === pageDates[f] ? o : { hash: pageDates[f], date: UPDATED };
}
fs.writeFileSync(DATES_FILE, JSON.stringify(newDates, null, 1) + "\n");

const urls = written.map((f) => {
  const loc = pageUrl(f);
  const daily = f === "index.html" || f.startsWith("elpris-");
  return `  <url>
    <loc>${loc}</loc>
    <lastmod>${newDates[f].date}</lastmod>
    <changefreq>${daily ? "daily" : "monthly"}</changefreq>
  </url>`;
});
fs.writeFileSync(
  path.join(ROOT, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`
);

console.log("Skrev", written.concat("404.html", "sitemap.xml").join(", "));
