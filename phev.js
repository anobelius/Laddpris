/* Voltladd – räknare för Volvos laddhybrider (V60 T6, XC60 T8, XC90 T8).
 * Hämtar dagens (och efter kl. 13 morgondagens) spotpriser och räknar ut vad en
 * full laddning kostar, när den blir billigast och vad man sparar mot att köra på bensin. */
(function () {
  "use strict";
  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var LOSS = 0.9; // cirka 10 % laddförluster
  // Ungefärliga värden: användbart batteri, max AC-laddning, elförbrukning och bensin med tomt batteri.
  var MODELS = {
    "v60-t6": { name: "Volvo V60 T6", bat: 14.7, ac: 6.4, kwh: 1.9, lpm: 0.7 },
    "xc60-t8": { name: "Volvo XC60 T8", bat: 14.7, ac: 6.4, kwh: 2.1, lpm: 0.75 },
    "xc90-t8": { name: "Volvo XC90 T8", bat: 14.7, ac: 6.4, kwh: 2.4, lpm: 0.85 }
  };
  var $ = function (id) { return document.getElementById(id); };
  var form = $("ph-form");

  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { /* privat läge */ }
  if (["SE1", "SE2", "SE3", "SE4"].indexOf(saved.area) >= 0) {
    var r = form.querySelector('input[name="area"][value="' + saved.area + '"]');
    if (r) r.checked = true;
  }
  var fees = typeof saved.fees === "number" && saved.feesV ? saved.fees : 80;
  $("ph-fees").value = fees;

  function num(id, def, max) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    if (!isFinite(v) || v < 0) return def;
    return max != null ? Math.min(v, max) : v;
  }
  function radio(name) { return form.querySelector('input[name="' + name + '"]:checked').value; }
  function kr(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; }
  function kr2(v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr"; }
  function dec(v, d) { return v.toLocaleString("sv-SE", { maximumFractionDigits: d == null ? 1 : d }); }
  function hm(h) {
    var m = Math.round(h * 60);
    return Math.floor(m / 60) + "\u00a0h" + (m % 60 ? " " + (m % 60) + "\u00a0min" : "");
  }
  function clock(d) {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d);
  }
  function isoDay(d) {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }

  // Priser per område: { slots: [{start, end, spot}], avgToday }
  var prices = {};
  function load(area) {
    if (prices[area]) return prices[area];
    var now = new Date(), t = isoDay(now), tm = isoDay(new Date(now.getTime() + 864e5));
    function get(iso) {
      return fetch(API + iso.slice(0, 4) + "/" + iso.slice(5) + "_" + area + ".json", { cache: "no-cache" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    prices[area] = Promise.all([get(t), get(tm)]).then(function (days) {
      if (!days[0]) { delete prices[area]; return null; }
      var slots = [], sum = 0, w = 0;
      days.forEach(function (rows, di) {
        (rows || []).forEach(function (r) {
          var s = new Date(r.time_start), e = new Date(r.time_end), spot = Number(r.SEK_per_kWh) * 1.25;
          slots.push({ start: s, end: e, spot: spot });
          if (di === 0) { var h = (e - s) / 3.6e6; sum += spot * h; w += h; }
        });
      });
      slots.sort(function (a, b) { return a.start - b.start; });
      return { slots: slots, avgToday: w ? sum / w : null, hasTomorrow: !!days[1] };
    });
    return prices[area];
  }

  // Billigaste sammanhängande laddning från nu: kostnad i kr för `energy` kWh med effekten `kw`.
  function cheapest(slots, energy, kw, feeKr) {
    var now = Date.now(), best = null;
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].end <= now) continue;
      var start = Math.max(now, slots[i].start.getTime()), left = energy, cost = 0, t = start;
      for (var j = i; j < slots.length && left > 1e-9; j++) {
        var from = Math.max(t, slots[j].start.getTime()), hours = (slots[j].end - from) / 3.6e6;
        if (hours <= 0) continue;
        var e = Math.min(left, hours * kw);
        cost += e * (slots[j].spot + feeKr); left -= e; t = from + e / kw * 3.6e6;
      }
      if (left > 1e-9) break; // priserna räcker inte längre fram
      if (!best || cost < best.cost - 1e-9) best = { cost: cost, start: new Date(start), end: new Date(t) };
    }
    return best;
  }

  var elTouched = false;
  $("ph-el").addEventListener("input", function () { elTouched = true; });

  var token = 0;
  function render() {
    var m = MODELS[radio("model")], area = radio("area");
    var box = parseFloat(radio("box")), kw = Math.min(box, m.ac);
    fees = num("ph-fees", 80, 500);
    var feeKr = fees / 100;
    var grid = m.bat / LOSS; // kWh från elnätet för 0–100 %
    var hours = grid / kw;
    var range = m.bat / m.kwh; // mil på el

    $("ph-grid").textContent = dec(grid) + "\u00a0kWh";
    $("ph-time").textContent = hm(hours);
    $("ph-time-t").textContent = "med " + dec(kw) + "\u00a0kW";
    $("ph-range").textContent = "ca " + dec(range) + "\u00a0mil";
    $("ph-box-note").textContent = box > m.ac
      ? "Bilen laddar med högst " + dec(m.ac) + " kW, så en starkare laddbox gör ingen skillnad. Äldre årsmodeller (före cirka 2023) laddar med högst 3,7 kW."
      : box === 2.3 ? "Ett vanligt uttag fungerar, men en laddbox är säkrare och snabbare." : "";

    var my = ++token;
    load(area).then(function (p) {
      if (my !== token) return;
      if (p && p.avgToday != null && !elTouched) $("ph-el").value = (p.avgToday + feeKr).toFixed(2);
      $("ph-el-note").textContent = p && p.avgToday != null
        ? "Elpriset är ifyllt med dagens snittpris i " + area + ", " + Math.round(p.avgToday * 100) + " öre/kWh inkl. moms, plus " + fees + " öre för nätavgift, energiskatt och påslag."
        : "Kunde inte hämta dagens elpris – räknar med 2 kr/kWh. Ändra till ditt eget pris om du vill.";
      var el = num("ph-el", 2, 20);
      var petrol = num("ph-petrol", 18, 50), lpm = num("ph-lpm", m.lpm, 3);
      var day = num("ph-day", 4, 50);

      $("ph-cost").textContent = kr(grid * el);
      var best = p ? cheapest(p.slots, grid, kw, feeKr) : null;
      if (best) {
        $("ph-best").textContent = kr(best.cost);
        $("ph-best-t").textContent = clock(best.start) + "–" + clock(best.end) + (isoDay(best.start) !== isoDay(new Date()) ? " i morgon" : "");
      } else {
        $("ph-best").textContent = "–";
        $("ph-best-t").textContent = "";
      }

      var elMil = m.kwh / LOSS * el, bMil = lpm * petrol;
      var elDay = Math.min(day, range);
      var withCharge = (elDay * elMil + (day - elDay) * bMil) * 30;
      var noCharge = day * bMil * 30;
      var rows = [
        ["Laddar varje natt", withCharge, day > elDay ? dec(elDay) + " mil på el och " + dec(day - elDay) + " mil på bensin per dag" : "allt på el"],
        ["Laddar aldrig", noCharge, dec(lpm, 2) + " l/mil à " + dec(petrol, 2) + " kr"]
      ];
      var max = Math.max(withCharge, noCharge) || 1;
      var list = $("ph-rows");
      list.innerHTML = "";
      rows.forEach(function (r, i) {
        var li = document.createElement("li");
        if (i === 0 && withCharge <= noCharge) li.className = "best";
        if (i === 1 && noCharge < withCharge) li.className = "best";
        var t = document.createElement("div"); t.className = "cmp-top";
        var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
        var c = document.createElement("strong"); c.textContent = kr(r[1]) + "/mån";
        t.append(n, c);
        var s = document.createElement("small"); s.textContent = kr(r[1] * 12) + "/år · " + r[2];
        var bar = document.createElement("div"); bar.className = "cmp-bar";
        var f = document.createElement("i"); f.style.width = (r[1] / max * 100) + "%";
        bar.appendChild(f);
        li.append(t, s, bar);
        list.appendChild(li);
      });

      var out = $("ph-summary");
      out.textContent = "";
      var b = document.createElement("strong");
      if (elMil < bMil) {
        b.textContent = kr((noCharge - withCharge) * 12) + " per år";
        out.append("På el kostar " + m.name + " ungefär " + kr2(elMil) + " per mil, mot " + kr2(bMil) +
          " på bensin. Laddar du varje natt sparar du ungefär ", b, " när du kör " + dec(day) + " mil om dagen.");
      } else {
        b.textContent = kr2(elMil) + " per mil";
        out.append("Med det här elpriset kostar det ", b, " att köra på el, mot " + kr2(bMil) + " på bensin. Ladda när elen är billigare.");
      }
    });
  }

  form.addEventListener("change", function (e) {
    if (e.target.name === "model") {
      var m = MODELS[radio("model")];
      $("ph-lpm").value = m.lpm;
    }
    if (e.target.name === "area") elTouched = false;
    render();
  });
  form.addEventListener("input", function (e) { if (e.target.type !== "radio") render(); });
  // Förvälj bil: ?bil=xc90-t8 i adressen, annars bilen som är sparad i kalkylatorn.
  var want = (location.search.match(/[?&]bil=([a-z0-9-]+)/) || [])[1] ||
    (saved.car && saved.car.indexOf("volvo-") === 0 ? saved.car.slice(6) : "");
  if (MODELS[want]) {
    form.querySelector('input[name="model"][value="' + want + '"]').checked = true;
  }
  $("ph-lpm").value = MODELS[radio("model")].lpm;
  render();
})();
