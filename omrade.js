/* Elladd – elområdesväljaren: klick på kartan väljer område, och rutorna visar
 * spotpriset just nu i alla fyra elområden (elprisetjustnu.se, SEK/kWh exkl. moms).
 * Priserna visas utan moms; rutan "Visa priserna inkl. moms" lägger till 25 % (valet sparas). */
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
    try { vatBox.checked = localStorage.getItem(VAT_KEY) === "1"; } catch (e) { /* privat läge */ }
    vatBox.addEventListener("change", function () {
      try { localStorage.setItem(VAT_KEY, vatBox.checked ? "1" : "0"); } catch (e) { /* privat läge */ }
    });
  }
  var now = {};

  // Klick på kartan = klick på motsvarande ruta (samma händelser som ett vanligt val).
  pick.querySelector(".area-map").addEventListener("click", function (e) {
    var path = e.target.closest("[data-area-map]");
    if (!path) return;
    var radio = pick.querySelector('input[name="area"][value="' + path.getAttribute("data-area-map") + '"]');
    if (!radio || radio.checked) return;
    radio.checked = true;
    radio.dispatchEvent(new Event("input", { bubbles: true }));
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  });

  function stockholmDate(d) {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }

  function show() {
    var vat = !!(vatBox && vatBox.checked);
    var any = false;
    AREAS.forEach(function (a) {
      var el = pick.querySelector('[data-now="' + a + '"]');
      if (!el) return;
      if (now[a] == null) { el.textContent = ""; return; }
      any = true;
      el.textContent = Math.round(now[a] * (vat ? 1.25 : 1) * 100).toLocaleString("sv-SE") + "\u00a0öre";
      var unit = document.createElement("span");
      unit.className = "area-unit";
      unit.textContent = "/kWh";
      el.appendChild(unit);
    });
    if (vatLabel) vatLabel.hidden = !any;
    if (note) {
      note.hidden = !any;
      note.textContent = "Spotpris just nu, " + (vat ? "inkl." : "exkl.") + " moms.";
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
  function load() {
    var iso = stockholmDate(new Date());
    if (iso === loaded) { current(); return; }
    loaded = iso;
    AREAS.forEach(function (a) {
      fetch(API + iso.slice(0, 4) + "/" + iso.slice(5) + "_" + a + ".json")
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (rows) {
          if (!rows) return;
          rowsBy[a] = rows;
          current();
        })
        .catch(function () { /* utan pris visas bara ort */ });
    });
  }
  load();
  setInterval(load, 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  if (vatBox) vatBox.addEventListener("change", show);
})();
