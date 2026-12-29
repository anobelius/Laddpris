/* Elladda – elområdesväljaren: klick på kartan väljer område, och rutorna visar
 * spotpriset just nu i alla fyra elområden (elprisetjustnu.se, SEK/kWh exkl. moms).
 * Priserna visas inkl. moms som standard; rutan "Visa priserna inkl. moms" kan bockas ur (valet sparas). */
(function () {
  "use strict";
  var pick = document.querySelector(".area-pick");
  if (!pick) return;
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var AREAS = ["SE1", "SE2", "SE3", "SE4"];
  var note = document.querySelector(".area-note");
  // Sidor med en egen momsruta (imorgon, historik) styr rutorna med den i stället.
  var ownVat = !document.getElementById("area-vat") && document.getElementById("vat");
  var vatBox = document.getElementById("area-vat") || ownVat;
  var vatLabel = document.querySelector(".area-vat");
  var VAT_KEY = "voltladd-area-vat";
  if (vatBox && !ownVat) {
    // Inkl. moms som standard, som resten av sajten. Bara ett aktivt val ("0") visar exkl. moms.
    vatBox.checked = true;
    try { vatBox.checked = localStorage.getItem(VAT_KEY) !== "0"; } catch (e) { /* privat läge */ }
    vatBox.addEventListener("change", function () {
      try { localStorage.setItem(VAT_KEY, vatBox.checked ? "1" : "0"); } catch (e) { /* privat läge */ }
    });
  }
  var now = {};
  // På sidan Elpris imorgon visar rutorna morgondagens snittpris när det är publicerat.
  var dayMode = pick.getAttribute("data-day") === "tomorrow";
  var tomorrowAvg = {};

  function fire(radio) {
    radio.dispatchEvent(new Event("input", { bubbles: true }));
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // I kalkylatorn (inget förvalt område) kan ett valt område väljas bort igen med ett nytt klick.
  var canToggle = pick.hasAttribute("data-toggle");
  // Klick på kartan = klick på motsvarande ruta (samma händelser som ett vanligt val).
  pick.querySelector(".area-map").addEventListener("click", function (e) {
    var path = e.target.closest("[data-area-map]");
    if (!path) return;
    var radio = pick.querySelector('input[name="area"][value="' + path.getAttribute("data-area-map") + '"]');
    if (!radio || radio.disabled) return; // låst till platsen
    if (radio.checked) {
      if (canToggle) { radio.checked = false; fire(radio); }
      return;
    }
    radio.checked = true;
    fire(radio);
  });
  if (canToggle) {
    // Kom ihåg om rutan redan var vald när klicket började; i så fall väljs den bort.
    var wasOn = null;
    var remember = function (e) {
      var label = e.target.closest && e.target.closest("label");
      var r = label && label.querySelector('input[name="area"]');
      wasOn = r && r.checked ? r : null;
    };
    pick.addEventListener("pointerdown", remember);
    pick.addEventListener("click", function (e) {
      var r = e.target;
      if (!r.matches || !r.matches('input[name="area"]')) return;
      if (wasOn === r) { r.checked = false; fire(r); }
      wasOn = null;
    });
  }

  function stockholmDate(d) {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }

  function show() {
    var vat = !!(vatBox && vatBox.checked);
    var any = false;
    var useT = dayMode && AREAS.every(function (a) { return tomorrowAvg[a] != null; });
    AREAS.forEach(function (a) {
      var el = pick.querySelector('[data-now="' + a + '"]');
      if (!el) return;
      var v = useT ? tomorrowAvg[a] : now[a];
      if (v == null) { el.textContent = ""; return; }
      any = true;
      el.textContent = (Math.round(v * (vat ? 1.25 : 1) * 100) + 0).toLocaleString("sv-SE") + "\u00a0öre";
      var unit = document.createElement("span");
      unit.className = "area-unit";
      unit.textContent = "/kWh";
      el.appendChild(unit);
    });
    if (vatLabel) vatLabel.hidden = !any;
    if (note) {
      note.hidden = !any;
      note.textContent = (useT ? "Snittpris imorgon, " : "Spotpris just nu, ") + (vat ? "inkl." : "exkl.") + " moms.";
    }
  }

  // Dagens priser hämtas en gång per dygn; priset "just nu" räknas om varje minut,
  // så att rutorna byter pris när en ny kvart börjar.
  var rowsBy = {}, loaded = "";
  function current() {
    var t = Date.now();
    AREAS.forEach(function (a) {
      now[a] = null;
      (rowsBy[a] || []).some(function (r) {
        if (new Date(r.time_start) <= t && t < new Date(r.time_end)) { now[a] = Number(r.SEK_per_kWh); return true; }
        return false;
      });
    });
    show();
  }
  // Morgondagens priser kommer runt kl. 13: försök igen var tionde minut tills alla fyra finns.
  var tLoaded = "", tTried = 0;
  function loadTomorrow(iso) {
    if (tLoaded !== iso) { tLoaded = iso; tomorrowAvg = {}; tTried = 0; }
    if (AREAS.every(function (a) { return tomorrowAvg[a] != null; }) || Date.now() - tTried < 6e5) return;
    // Morgondagens priser publiceras runt kl. 13 – fråga inte innan kl. 12.
    if (+new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", hourCycle: "h23" }).format(new Date()) < 12) return;
    tTried = Date.now();
    var t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 1);
    var tIso = t.toISOString().slice(0, 10);
    AREAS.forEach(function (a) {
      if (tomorrowAvg[a] != null) return;
      fetch(API + tIso.slice(0, 4) + "/" + tIso.slice(5) + "_" + a + ".json")
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (rows) {
          if (!rows || !rows.length) return;
          tomorrowAvg[a] = rows.reduce(function (x, r) { return x + Number(r.SEK_per_kWh); }, 0) / rows.length;
          show();
        })
        .catch(function () { /* morgondagens priser saknas än */ });
    });
  }
  // Ett område som inte gick att hämta försöks igen vid nästa körning (varje minut).
  var pending = {};
  function load() {
    var iso = stockholmDate(new Date());
    if (dayMode) loadTomorrow(iso);
    if (iso !== loaded) { loaded = iso; rowsBy = {}; pending = {}; }
    AREAS.forEach(function (a) {
      if (rowsBy[a] || pending[a]) return;
      pending[a] = true;
      fetch(API + iso.slice(0, 4) + "/" + iso.slice(5) + "_" + a + ".json")
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (rows) {
          if (iso !== loaded) return; // dygnet hann bytas
          pending[a] = false;
          if (!rows) return;
          rowsBy[a] = rows;
          current();
        })
        .catch(function () { if (iso === loaded) pending[a] = false; /* utan pris visas bara ort */ });
    });
    current();
  }
  load();
  setInterval(load, 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  if (vatBox) vatBox.addEventListener("change", show);
})();
