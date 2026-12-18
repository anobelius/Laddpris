/* Voltladd – räknare för laddning i bostadsrättsförening. Använder cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var LOSS = 0.9;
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
    o.textContent = c.brand + " " + c.model;
    groups[c.brand].appendChild(o);
  });
  try {
    var saved = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
    sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "tesla-model-y-long-range";
  } catch (e) { sel.value = "tesla-model-y-long-range"; }

  function num(id, def) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    return isFinite(v) && v >= 0 ? v : def;
  }
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }
  function kr2(v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr"; }

  function render() {
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    var mil = num("brf-mil", 125);
    var kwh = mil * car.mil / LOSS;
    var rows = [
      ["Föreningens laddplats", kwh * num("brf-price", 2.5) + num("brf-fee", 0), "Pris per kWh + månadsavgift"],
      ["Publik laddning", kwh * num("brf-public", 5), "Snabb- eller destinationsladdning"]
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
      s.textContent = kr(r[1] * 12) + "/år · " + (mil ? kr2(r[1] / mil) + "/mil · " : "") + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
      bar.appendChild(f);
      li.append(t, s, bar);
      list.appendChild(li);
    });
    $("brf-note").textContent = mil + " mil/månad med " + car.brand + " " + car.model + " ≈ " +
      Math.round(kwh) + " kWh inklusive laddförluster.";
  }
  sel.addEventListener("change", render);
  $("brf-form").addEventListener("input", render);
  render();
})();
