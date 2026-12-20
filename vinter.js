/* Voltladd – räknare: räckvidd och kostnad per mil för elbilen på vintern. Använder cars.js.
 * Bilens förbrukning i cars.js gäller blandad körning i milt väder. I kyla räknas den upp
 * med ungefärliga faktorer (kupévärme, kallt batteri, vinterdäck). Elpriset fylls i med
 * dagens snittpris i valt elområde (inkl. moms) plus nätavgift, energiskatt och påslag. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var LOSS = 0.9;
  // Förbrukning jämfört med milt väder, ungefärligt.
  var TEMP = { "0": 1.2, "-10": 1.35, "-20": 1.55 };
  var SHORT = 1.15; // korta resor: kupén och batteriet hinner inte bli varma
  var $ = function (id) { return document.getElementById(id); };
  var sel = $("vi-car");

  var groups = {};
  CARS.forEach(function (c) {
    if (!groups[c.brand]) {
      groups[c.brand] = document.createElement("optgroup");
      groups[c.brand].label = c.brand;
      sel.appendChild(groups[c.brand]);
    }
    var o = document.createElement("option");
    o.value = c.id;
    o.textContent = c.brand + " " + c.model;
    groups[c.brand].appendChild(o);
  });
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { /* privat läge */ }
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  sel.addEventListener("change", function () {
    try {
      var s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
      s.car = sel.value;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch (e) { /* privat läge */ }
  });
  // Sökruta i stället för rullista (bilsok.js).
  if (window.voltladdCarSearch) window.voltladdCarSearch("vi-car");
  function hasCar() {
    var has = !!sel.value;
    $("vi-pick").hidden = has;
    Array.prototype.forEach.call(document.querySelectorAll("[data-needs-car]"), function (e) { e.hidden = !has; });
    return has;
  }

  var area = ["SE1", "SE2", "SE3", "SE4"].indexOf(saved.area) >= 0 ? saved.area : "SE3";
  var fees = typeof saved.fees === "number" && saved.feesV ? saved.fees : 80;

  function num(id, def, max) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    if (!isFinite(v) || v < 0) return def;
    return max != null ? Math.min(v, max) : v;
  }
  function n(v, d) { return v.toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }

  var elTouched = false;
  $("vi-el").addEventListener("input", function () { elTouched = true; });
  var today = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  fetch(API + today.slice(0, 4) + "/" + today.slice(5) + "_" + area + ".json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (rows) {
      var sum = 0, w = 0;
      rows.forEach(function (r) {
        var h = (new Date(r.time_end) - new Date(r.time_start)) / 3.6e6;
        sum += Number(r.SEK_per_kWh) * 1.25 * h; w += h;
      });
      if (!w) return;
      var spot = sum / w, total = spot + fees / 100;
      if (!elTouched) $("vi-el").value = total.toFixed(2);
      $("vi-el-note").textContent = "Ifyllt med dagens snittpris i " + area + ", " +
        Math.round(spot * 100) + " öre/kWh inkl. moms, plus " + fees + " öre för nätavgift, energiskatt och påslag. Ändra till ditt eget pris om du vill.";
      render();
    })
    .catch(function () {
      $("vi-el-note").textContent = "Kunde inte hämta dagens elpris – räknar med 2 kr/kWh. Ändra till ditt eget pris om du vill.";
    });

  function render() {
    if (!hasCar()) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    var t = $("vi-temp").value;
    var f = (TEMP[t] || TEMP["-10"]) * ($("vi-short").checked ? SHORT : 1);
    var mil = num("vi-mil", 125);
    var el = num("vi-el", 2);
    var cons = [car.mil, car.mil * f];
    var rows = [
      ["Milt väder (ca +15 °C)", cons[0]],
      ["Vinter (" + (t === "0" ? "0" : "\u2212" + t.slice(1)) + " °C" + ($("vi-short").checked ? ", korta resor" : "") + ")", cons[1]]
    ];
    var max = cons[1] / LOSS * el || 1;
    var list = $("vi-rows");
    list.innerHTML = "";
    rows.forEach(function (r, i) {
      var perMil = r[1] / LOSS * el;
      var li = document.createElement("li");
      if (i === 0) li.className = "best";
      var top = document.createElement("div"); top.className = "cmp-top";
      var nm = document.createElement("span"); nm.className = "cmp-name"; nm.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = n(perMil, 2) + "\u00a0kr/mil";
      top.append(nm, c);
      var s = document.createElement("small");
      s.textContent = "räckvidd ca " + n(car.kwh / r[1], 0) + " mil · " + n(r[1], 2) + " kWh/mil · " + kr(perMil * mil) + "/mån";
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var fill = document.createElement("i"); fill.style.width = (perMil / max * 100) + "%";
      bar.appendChild(fill);
      li.append(top, s, bar);
      list.appendChild(li);
    });

    var out = $("vi-summary");
    out.textContent = "";
    var b1 = document.createElement("strong");
    b1.textContent = "ca " + n(car.kwh / cons[1], 0) + " mil";
    var b2 = document.createElement("strong");
    b2.textContent = kr((cons[1] - cons[0]) / LOSS * el * mil) + " mer per månad";
    out.append("På vintern räcker " + car.brand + " " + car.model + " ", b1,
      " på en full laddning – ungefär " + Math.round((1 - 1 / f) * 100) + " procent kortare än i milt väder. Om du kör " +
      n(mil, 0) + " mil i månaden kostar laddningen ungefär ", b2, ".");
  }
  sel.addEventListener("change", render);
  $("vi-form").addEventListener("input", render);
  $("vi-form").addEventListener("change", render);
  $("vi-short").addEventListener("change", render);
  render();
})();
