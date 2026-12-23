/* Elladda – räknare: elbil jämfört med bensin- och dieselbil. Använder cars.js.
 * Elpriset fylls i med dagens snittpris i valt elområde (inkl. moms) plus
 * nätavgift, energiskatt och påslag. Det går att ändra för hand. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var LOSS_HOME = 0.9, LOSS_FAST = 0.95;
  var $ = function (id) { return document.getElementById(id); };
  var sel = $("eb-car");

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
  // Ingen förvald bil: besökaren väljer sin egen. Valet sparas och gäller på alla sidor.
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  sel.addEventListener("change", function () {
    try {
      var s = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
      s.car = sel.value;
      localStorage.setItem("voltladd-settings-v1", JSON.stringify(s));
    } catch (e) { /* privat läge */ }
  });
  // Sökruta i stället för rullista (bilsok.js).
  if (window.voltladdCarSearch) window.voltladdCarSearch("eb-car");
  // Visar "Välj din bil" eller resultatet. Returnerar true när en bil är vald.
  function hasCar(pickId) {
    var has = !!sel.value;
    $(pickId).hidden = has;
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
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }
  function kr2(v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr"; }

  // Dagens snittpris i elområdet, inkl. moms, plus nätavgift m.m.
  var elTouched = false;
  $("eb-el").addEventListener("input", function () { elTouched = true; });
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
      if (!elTouched) $("eb-el").value = total.toFixed(2);
      $("eb-el-note").textContent = "Ifyllt med dagens snittpris i " + area + ", " +
        Math.round(spot * 100) + " öre/kWh inkl. moms, plus " + fees + " öre för nätavgift, energiskatt och påslag. Ändra till ditt eget pris om du vill.";
      render();
    })
    .catch(function () {
      $("eb-el-note").textContent = "Kunde inte hämta dagens elpris – räknar med 2 kr/kWh. Ändra till ditt eget pris om du vill.";
    });

  function render() {
    if (!hasCar("eb-pick")) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    var mil = num("eb-mil", 125);
    var el = num("eb-el", 2);
    var share = num("eb-share", 10, 100) / 100;
    var fast = num("eb-fast", 6.5);
    var petrol = num("eb-petrol", 18.4), lpm = num("eb-lpm", 0.65);
    var diesel = num("eb-diesel", 22.8), dpm = num("eb-dpm", 0.55);

    var elMil = car.mil * ((1 - share) * el / LOSS_HOME + share * fast / LOSS_FAST);
    var rows = [
      ["Elbil: " + car.brand + " " + car.model, elMil,
        car.mil.toLocaleString("sv-SE") + " kWh/mil" + (share > 0 ? ", " + Math.round(share * 100) + " % snabbladdat" : ", laddas hemma")],
      ["Bensinbil", petrol * lpm, lpm.toLocaleString("sv-SE") + " l/mil à " + petrol.toLocaleString("sv-SE") + " kr"],
      ["Dieselbil", diesel * dpm, dpm.toLocaleString("sv-SE") + " l/mil à " + diesel.toLocaleString("sv-SE") + " kr"]
    ];
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; })) || 1;
    var min = Math.min.apply(null, rows.map(function (r) { return r[1]; }));
    var list = $("eb-rows");
    list.innerHTML = "";
    rows.forEach(function (r) {
      var li = document.createElement("li");
      if (r[1] === min) li.className = "best";
      var t = document.createElement("div"); t.className = "cmp-top";
      var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = kr2(r[1]) + "/mil";
      t.append(n, c);
      var s = document.createElement("small");
      s.textContent = kr(r[1] * mil) + "/mån · " + kr(Math.round(r[1] * mil) * 12) + "/år · " + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
      bar.appendChild(f);
      li.append(t, s, bar);
      list.appendChild(li);
    });

    var out = $("eb-summary");
    out.textContent = "";
    // Skillnaden mellan årsbeloppen som visas i listan ovan.
    var save = (Math.round(rows[1][1] * mil) - Math.round(elMil * mil)) * 12;
    var b = document.createElement("strong");
    if (save >= 0) {
      b.textContent = kr(save) + " per år";
      out.append("Med elbilen sparar du ungefär ", b, " i drivmedel jämfört med bensinbilen, om du kör " + mil.toLocaleString("sv-SE") + " mil i månaden.");
    } else {
      b.textContent = kr(-save) + " per år";
      out.append("Med de här priserna kostar elbilen ungefär ", b, " mer i drivmedel än bensinbilen.");
    }
  }
  sel.addEventListener("change", render);
  $("eb-form").addEventListener("input", render);
  render();
})();
