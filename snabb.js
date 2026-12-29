/* Elladda – räknare för snabbladdning jämfört med hemmaladdning. Använder cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var utanForlust = false; // valet "Räkna med laddförluster" på startsidan
  try { utanForlust = (JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {}).losses === false; } catch (e) { /* privat läge */ }
  var LOSS_HOME = utanForlust ? 1 : 0.9;  // laddförluster vid laddning hemma (AC)
  var LOSS_FAST = utanForlust ? 1 : 0.95; // snabbladdare mäter el efter de flesta förlusterna
  var $ = function (id) { return document.getElementById(id); };
  var sel = $("sn-car");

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
  if (window.voltladdCarSearch) window.voltladdCarSearch("sn-car");
  // Visar "Välj din bil" eller resultatet. Returnerar true när en bil är vald.
  function hasCar(pickId) {
    var has = !!sel.value;
    $(pickId).hidden = has;
    Array.prototype.forEach.call(document.querySelectorAll("[data-needs-car]"), function (e) { e.hidden = !has; });
    return has;
  }

  function num(id, def, max) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    if (!isFinite(v) || v < 0) return def;
    return max != null ? Math.min(v, max) : v;
  }
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }

  function render() {
    if (!hasCar("sn-pick")) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    window.voltladdLas($("sn-share"), !car.dc);
    ["sn-share", "sn-drop", "sn-sub", "sn-fee"].forEach(function (id) { $(id).disabled = !car.dc; });
    if (!window.voltladdGiltiga($("sn-form"))) {
      $("sn-rows").textContent = "";
      $("sn-note").textContent = "Rätta fältet som är markerat, så räknar vi ut kostnaden.";
      return;
    }
    var mil = num("sn-mil", 125);
    var share = car.dc ? num("sn-share", 20, 100) / 100 : 0;
    var home = num("sn-home", 2);
    var drop = num("sn-drop", 6.5);
    var sub = num("sn-sub", 3.9);
    var fee = num("sn-fee", 135);

    // Kostnad per månad för de tre alternativen. use och loss: vinterläget från startsidan (årsbeloppet räknas utan).
    var costs = function (use, loss) {
      var batt = mil * car.mil * use;         // kWh till batteriet per månad
      var homeKwh = batt * (1 - share) / loss, fastKwh = batt * share / LOSS_FAST;
      return [batt / loss * home, homeKwh * home + fastKwh * drop, homeKwh * home + fastKwh * sub + fee]; // avgiften betalas även utan snabbladdning
    };
    var w = window.voltladdWinter();
    var year = costs(1, LOSS_HOME), month = w ? costs(window.voltladdUse(w, car), utanForlust ? 1 : w.loss) : year;
    var rows = [
      ["Allt hemma", month[0], "Bara hemmaladdning"],
      ["Med snabbladdning utan abonnemang", month[1], Math.round(share * 100) + " % snabbladdat, " + drop.toLocaleString("sv-SE") + " kr/kWh"],
      [share > 0 ? "Med snabbladdning och abonnemang" : "Med abonnemang som inte används", month[2], Math.round(share * 100) + " % snabbladdat, " + sub.toLocaleString("sv-SE") + " kr/kWh + " + kr(fee) + "/mån"]
    ];
    // Utan likström (CCS/CHAdeMO) går det inte att snabbladda: då visas bara hemmaladdningen.
    if (!car.dc) rows.length = 1;
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; })) || 1;
    var min = Math.min.apply(null, rows.slice(1).map(function (r) { return r[1]; }));
    var list = $("sn-rows");
    list.innerHTML = "";
    rows.forEach(function (r, i) {
      var li = document.createElement("li");
      if (i > 0 && share > 0 && r[1] === min) li.className = "best";
      var t = document.createElement("div"); t.className = "cmp-top";
      var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = kr(r[1]) + (w ? "/vintermånad" : "/mån");
      t.append(n, c);
      var s = document.createElement("small");
      s.textContent = kr(year[i] * 12) + (w ? "/år utan vinterpåslag · " : "/år · ") + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
      bar.appendChild(f);
      li.append(t, s, bar);
      list.appendChild(li);
    });

    var winterTxt = w ? " Månadsbeloppen räknas med " + w.text + ", som du valt på startsidan. Årsbeloppen är utan vinterpåslag." : "";
    $("sn-loss").hidden = utanForlust;
    if (w && !utanForlust) $("sn-loss").textContent = " Laddförlusterna hemma är cirka " + Math.round((1 - w.loss) * 100) + " procent i månadsbeloppen och 10 procent i årsbeloppen, och 5 procent vid snabbladdning.";
    if (utanForlust) winterTxt += " Laddförluster är inte medräknade, som du valt på startsidan.";
    if (!car.dc) {
      $("sn-note").textContent = window.voltladdName(car) + " kan inte snabbladda med likström (CCS eller CHAdeMO), så ett abonnemang för snabbladdning ger ingenting. På resan laddar den på vanliga publika stolpar med växelström." + winterTxt;
      return;
    }
    // En laddning 10–80 % på resan
    var e1080 = car.kwh * 0.7 / LOSS_FAST;
    var even = drop > sub ? fee / (drop - sub) : Infinity;
    $("sn-note").textContent = "En snabbladdning 10–80 % i en " + window.voltladdName(car) + " (ca " +
      Math.round(e1080) + " kWh) kostar ungefär " + kr(e1080 * drop) + " utan abonnemang och " +
      kr(e1080 * sub) + " med abonnemang. Samma mängd hemma kostar ca " + kr(car.kwh * 0.7 / (w && !utanForlust ? w.loss : LOSS_HOME) * home) + "." +
      (isFinite(even) ? " Abonnemanget lönar sig om du snabbladdar mer än ca " + Math.round(even) + " kWh i månaden." :
        fee > 0 ? " Med de här priserna lönar sig abonnemanget aldrig, eftersom priset per kWh inte blir lägre." : "") +
      (car.dcVal ? " Räkna bara med snabbladdning om din bil har uttag för snabbladdning (" + (car.uttag || "CCS") + "), som är tillval. Utan det ger ett abonnemang ingenting." : "") +
      winterTxt;
  }
  sel.addEventListener("change", render);
  $("sn-form").addEventListener("input", render);
  render();
})();
