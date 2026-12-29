/* Elladda – räknare: elbil jämfört med bensin- och dieselbil. Använder cars.js.
 * Elpriset fylls i med årets snittpris i valt elområde (inkl. moms) plus
 * nätavgift, energiskatt och påslag. Det går att ändra för hand. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var TZ = "Europe/Stockholm";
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
    o.textContent = window.voltladdName(c);
    groups[c.brand].appendChild(o);
  });
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { /* privat läge */ }
  // Ingen förvald bil: besökaren väljer sin egen. Valet sparas och gäller på alla sidor.
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  sel.addEventListener("change", function () { window.voltladdSparaBil(sel); });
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

  // Värdena från "Vad kostar en mil?" på startsidan följer med hit.
  if (saved.fuelV) [["petrolRaw", "eb-petrol"], ["lpmRaw", "eb-lpm"], ["dieselRaw", "eb-diesel"], ["dpmRaw", "eb-dpm"]].forEach(function (p) {
    if (saved[p[0]]) $(p[1]).value = saved[p[0]];
  });
  var noLoss = saved.losses === false;
  var feesTxt = fees.toLocaleString("sv-SE", { maximumFractionDigits: 1 });
  var fixed = saved.contract === "fixed" && isFinite(parseFloat(saved.contractFixedRaw)) ? saved.contractFixed || 0 : null;

  // Har besökaren valt fast pris används det. Annars snittpriset i elområdet de senaste 365 dagarna, inkl. moms, plus nätavgift m.m. Ett enskilt
  // dygns pris vore missvisande när resultatet visas per år.
  var elTouched = false;
  // Ifyllt elpris: värdet och texten under fältet. Skriver besökaren ett eget pris sägs det, med en väg tillbaka.
  var fill = null;
  function setFill(value, text) {
    fill = { value: value, text: text };
    if (elTouched) { ownNote(); return; }
    $("eb-el").value = value;
    $("eb-el-note").textContent = text;
  }
  function ownNote() {
    var note = $("eb-el-note"), back = document.createElement("button"), v = parseFloat(String($("eb-el").value).replace(",", "."));
    note.textContent = !(v >= 0 && v <= 20) ? "" : "Räknat med ditt eget elpris, " + num("eb-el", 2).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kr/kWh. ";
    if (!fill) return;
    back.type = "button"; back.className = "link-btn";
    back.textContent = "Återställ till " + fill.value.replace(".", ",") + " kr";
    back.addEventListener("click", function () {
      elTouched = false;
      setFill(fill.value, fill.text);
      render();
      $("eb-el").focus();
    });
    note.append(back);
  }
  $("eb-el").addEventListener("input", function () { elTouched = true; ownNote(); });
  var today = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  var dayNo = function (iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5; };
  if (fixed != null) {
    setFill(((fixed + fees) / 100).toFixed(2), "Ifyllt med ditt fasta pris, " + fixed.toLocaleString("sv-SE", { maximumFractionDigits: 1 }) +
      " öre/kWh, plus " + feesTxt + " öre för nätavgift, energiskatt och påslag. Ändra om du vill.");
  } else fetch("data/elpris.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) {
      var end = dayNo(today) - dayNo(d.start) + 1;
      var vals = d[area].slice(Math.max(0, end - 365), end).filter(function (v) { return typeof v === "number"; });
      if (!vals.length) throw new Error("inga priser");
      var spot = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length / 100 * 1.25, total = spot + fees / 100;
      setFill(total.toFixed(2), "Ifyllt med snittpriset i " + area + " de senaste 365 dagarna, " +
        Math.round(spot * 100) + " öre/kWh inkl. moms, plus " + feesTxt + " öre för nätavgift, energiskatt och påslag. Ändra till ditt eget pris om du vill.");
      render();
    })
    .catch(function () {
      setFill("2.00", "Kunde inte hämta elpriset – räknar med 2 kr/kWh. Ändra till ditt eget pris om du vill.");
    });

  function render() {
    if (!hasCar("eb-pick")) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    window.voltladdLas($("eb-share"), !car.dc);
    $("eb-share").disabled = $("eb-fast").disabled = !car.dc;
    if (!window.voltladdGiltiga($("eb-form"))) {
      $("eb-rows").textContent = "";
      $("eb-summary").textContent = "Rätta fältet som är markerat, så räknar vi ut kostnaden.";
      return;
    }
    var mil = num("eb-mil", 125);
    var el = num("eb-el", 2);
    var share = num("eb-share", 0, 100) / 100;
    var fast = num("eb-fast", 6.5);
    // Utan likström (CCS/CHAdeMO) går det inte att snabbladda: då räknas allt som hemmaladdning.
    if (!car.dc) share = 0;
    var petrol = num("eb-petrol", 18.4), lpm = num("eb-lpm", 0.65);
    var diesel = num("eb-diesel", 22.8), dpm = num("eb-dpm", 0.55);

    // Vinterläget från startsidan gäller per mil och månad. Årsbeloppet räknas utan, eftersom det bara är kallt en del av året.
    var w = window.voltladdWinter();
    var elCost = function (use, loss) { return car.mil * use * ((1 - share) * el / loss + share * fast / (noLoss ? 1 : LOSS_FAST)); };
    var homeLoss = noLoss ? 1 : LOSS_HOME;
    var elMil = w ? elCost(window.voltladdUse(w, car), noLoss ? 1 : w.loss) : elCost(1, homeLoss), elYear = elCost(1, homeLoss);
    var rows = [
      ["Elbil: " + window.voltladdName(car), elMil,
        (car.mil * window.voltladdUse(w, car)).toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + " kWh/mil" + (share > 0 ? ", " + Math.round(share * 100) + " % snabbladdat" : ", laddas hemma")],
      ["Bensinbil", petrol * lpm, lpm.toLocaleString("sv-SE") + " l/mil à " + petrol.toLocaleString("sv-SE") + " kr"],
      ["Dieselbil", diesel * dpm, dpm.toLocaleString("sv-SE") + " l/mil à " + diesel.toLocaleString("sv-SE") + " kr"]
    ];
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; })) || 1;
    var min = Math.min.apply(null, rows.map(function (r) { return r[1]; }));
    var list = $("eb-rows");
    list.innerHTML = "";
    rows.forEach(function (r, i) {
      var li = document.createElement("li");
      if (r[1] === min) li.className = "best";
      var t = document.createElement("div"); t.className = "cmp-top";
      var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = kr2(r[1]) + "/mil";
      t.append(n, c);
      var s = document.createElement("small");
      s.textContent = kr(r[1] * mil) + (w && !i ? "/vintermånad" : "/mån") + " · " + kr((i ? r[1] : elYear) * mil * 12) + (w && !i ? "/år utan vinterpåslag" : "/år") + " · " + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
      bar.appendChild(f);
      li.append(t, s, bar);
      list.appendChild(li);
    });

    var out = $("eb-summary");
    out.textContent = "";
    var save = Math.round((rows[1][1] - elYear) * mil * 12);
    var b = document.createElement("strong");
    if (!save) {
      out.append(mil ? "Med de här priserna kostar elbilen och bensinbilen ungefär lika mycket i drivmedel." : "Fyll i hur långt du kör för att se skillnaden per år.");
    } else if (save > 0) {
      b.textContent = kr(save) + " per år";
      out.append("Med elbilen sparar du ungefär ", b, " i drivmedel jämfört med bensinbilen, om du kör " + mil.toLocaleString("sv-SE") + " mil i månaden.");
    } else {
      b.textContent = kr(-save) + " per år";
      out.append("Med de här priserna kostar elbilen ungefär ", b, " mer i drivmedel än bensinbilen.");
    }
    if (!car.dc) out.append(" " + window.voltladdName(car) + " kan inte snabbladda med likström, så allt räknas som hemmaladdning. Laddar du på publika stolpar kan du skriva deras pris som elpris.");
    if (w) out.append(" Elbilen räknas med " + w.text + " per mil och månad, som du valt på startsidan. Årsbeloppen är utan vinterpåslag.");
    $("eb-loss").hidden = noLoss;
    if (w && !noLoss) $("eb-loss").textContent = "Elbilens månadsbelopp räknas med cirka " + Math.round((1 - w.loss) * 100) + " procent laddförluster hemma och årsbeloppet med 10 procent, och snabbladdning med 5 procent.";
    if (noLoss) out.append(" Laddförluster är inte medräknade, som du valt på startsidan.");
  }
  sel.addEventListener("change", render);
  $("eb-form").addEventListener("input", render);
  render();
})();
