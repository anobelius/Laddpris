/* Elladda – räknare för laddning i bostadsrättsförening. Använder cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var utanForlust = false; // valet "Räkna med laddförluster" på startsidan
  try { utanForlust = (JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {}).losses === false; } catch (e) { /* privat läge */ }
  var LOSS = utanForlust ? 1 : 0.9;
  var $ = function (id) { return document.getElementById(id); };
  var sel = $("brf-car");

  var groups = {};
  CARS.forEach(function (c) {
    if (!groups[c.brand]) {
      groups[c.brand] = document.createElement("optgroup");
      groups[c.brand].label = c.brand;
      sel.appendChild(groups[c.brand]);
    }
    var o = document.createElement("option");
    o.value = c.id;
    o.textContent = window.voltladdName(c);
    groups[c.brand].appendChild(o);
  });
  // Ingen förvald bil: besökaren väljer sin egen. Valet sparas och gäller på alla sidor.
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  try {
    var saved = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
    sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  } catch (e) { sel.value = ""; }
  sel.addEventListener("change", function () { window.voltladdSparaBil(sel); });
  // Sökruta i stället för rullista (bilsok.js).
  if (window.voltladdCarSearch) window.voltladdCarSearch("brf-car");
  // Visar "Välj din bil" eller resultatet. Returnerar true när en bil är vald.
  function hasCar(pickId) {
    var has = !!sel.value;
    $(pickId).hidden = has;
    Array.prototype.forEach.call(document.querySelectorAll("[data-needs-car]"), function (e) { e.hidden = !has; });
    return has;
  }

  function num(id, def) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    return isFinite(v) && v >= 0 ? v : def;
  }
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }
  function kr2(v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr"; }

  function render() {
    if (!hasCar("brf-pick")) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    if (!window.voltladdGiltiga($("brf-form"))) {
      $("brf-rows").textContent = "";
      $("brf-note").textContent = "Rätta fältet som är markerat, så räknar vi ut kostnaden.";
      return;
    }
    var mil = num("brf-mil", 125);
    // Vinterläget från startsidan gäller per månad; årsbeloppet räknas utan.
    var w = window.voltladdWinter();
    var yearKwh = mil * car.mil / LOSS, kwh = w ? mil * car.mil * window.voltladdUse(w, car) / (utanForlust ? 1 : w.loss) : yearKwh;
    var price = num("brf-price", 2.5), fee = num("brf-fee", 0), pub = num("brf-public", 5);
    var rows = [
      ["Föreningens laddplats", kwh * price + fee, "Pris per kWh + månadsavgift", yearKwh * price + fee],
      ["Publik AC-laddning", kwh * pub, "Vanlig laddstolpe, Typ 2", yearKwh * pub]
    ];
    var max = Math.max(rows[0][1], rows[1][1]) || 1;
    var list = $("brf-rows");
    list.innerHTML = "";
    rows.forEach(function (r, i) {
      var li = document.createElement("li");
      if (r[1] === Math.min(rows[0][1], rows[1][1])) li.className = "best";
      var t = document.createElement("div"); t.className = "cmp-top";
      var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = kr(r[1]) + "/mån";
      t.append(n, c);
      var s = document.createElement("small");
      s.textContent = kr(r[3] * 12) + "/år · " + (mil ? kr2(r[1] / mil) + "/mil · " : "") + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
      bar.appendChild(f);
      li.append(t, s, bar);
      list.appendChild(li);
    });
    $("brf-note").textContent = mil + " mil/månad med " + window.voltladdName(car) + " ≈ " +
      Math.round(kwh) + " kWh" + (utanForlust ? "" : " inklusive laddförluster") + (w ? " och " + w.text + ", som du valt på startsidan. Årsbeloppen är utan vinterpåslag." : ".") +
      (utanForlust ? " Laddförluster är inte medräknade, som du valt på startsidan." : " Laddförlusterna räknas som vid vanlig laddning (AC, ca " + Math.round((1 - (w ? w.loss : LOSS)) * 100) + " %).");
  }
  sel.addEventListener("change", render);
  $("brf-form").addEventListener("input", render);
  render();
})();
