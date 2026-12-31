/* Elladda – jämför två eller tre elbilar: räckvidd, laddning och kostnad per mil, månad och år.
 * Använder cars.js och bilsok.js. Bilarna ligger efter # i adressen, så att jämförelsen går att dela. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS, IDS = ["jf-1", "jf-2", "jf-3"], KEY = "voltladd-settings-v1", LOSS = 0.9;
  var $ = function (id) { return document.getElementById(id); };
  var find = function (id) { return CARS.filter(function (c) { return c.id === id; })[0]; };
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { /* privat läge */ }
  var kyla = window.voltladdLevel("cold"); // −10 °C, samma påslag som i kalkylatorn

  IDS.forEach(function (id, i) {
    var sel = $(id);
    sel.add(new Option("Ingen bil", ""));
    CARS.forEach(function (c) { sel.add(new Option(window.voltladdName(c), c.id)); });
    sel.addEventListener("change", function () {
      spara(); render();
      if (valda().length < 2 || $("jf-ut").hidden) return;
      // Två bilar valda: stäng tangentbordet och visa jämförelsen om den ligger utanför skärmen.
      $(id + "-search").blur();
      if ($("jf-tabell").getBoundingClientRect().top > innerHeight * .6) $("jf-svar").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
    window.voltladdCarSearch(id);
    document.querySelector('label[for="' + id + '-search"]').textContent = "Bil " + (i + 1) + (i === 2 ? " (om du vill)" : "");
    // Krysset tar bort bilen, precis som i kalkylatorn. Det går också att sudda namnet.
    var falt = $(id + "-search"), kryss = document.querySelector("#jf-kryss").content.firstElementChild.cloneNode(true);
    kryss.id = id + "-bort";
    falt.after(kryss);
    var bort = function () { sel.value = ""; falt.value = ""; spara(); render(); };
    kryss.addEventListener("click", function (e) { bort(); if (!e.detail) falt.focus(); });
    falt.addEventListener("blur", function () { if (sel.value && !falt.value.trim()) bort(); });
  });
  function satt(ids) {
    IDS.forEach(function (id, i) {
      $(id).value = find(ids[i]) ? ids[i] : "";
      $(id + "-search").value = $(id).value ? window.voltladdName(find(ids[i])) : "";
    });
  }
  function valda() { return IDS.map(function (id) { return find($(id).value); }).filter(Boolean); }
  function spara() {
    var ids = valda().map(function (c) { return c.id; });
    history.replaceState(null, "", location.pathname + location.search + (ids.length ? "#" + ids.join("+") : ""));
  }
  function franAdress() { return decodeURIComponent(location.hash.slice(1)).split("+").filter(find).slice(0, 3); }
  addEventListener("hashchange", function () {
    var ids = franAdress();
    if (!ids.length) return;
    satt(ids); render();
    $("jf-svar").scrollIntoView();
  });
  var start = franAdress();
  satt(start.length ? start : [saved.car]);

  // Elpriset: snittet i elområdet de senaste 365 dagarna, eller det egna fasta priset, plus avgifterna från kalkylatorn.
  var area = ["SE1", "SE2", "SE3", "SE4"].indexOf(saved.area) >= 0 ? saved.area : "SE3", egetPris = false;
  var fees = typeof saved.fees === "number" && saved.feesV ? saved.fees : area === "SE1" ? 68 : 80;
  var tal = function (v, d) { return v.toLocaleString("sv-SE", { maximumFractionDigits: d == null ? 1 : d }); };
  function fyll(ore, text) {
    if (egetPris) return;
    $("jf-el").value = (ore / 100).toFixed(2);
    $("jf-note").textContent = text + " Ändra till ditt eget pris om du vill.";
    render();
  }
  if (saved.contract === "fixed" && isFinite(parseFloat(saved.contractFixedRaw))) {
    var fast = saved.contractFixed || 0;
    fyll(fast + fees, "Ifyllt med ditt fasta pris, " + tal(fast) + " öre/kWh, plus " + tal(fees) + " öre i avgifter.");
  } else fetch("data/elpris.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
    var vals = d[area].filter(function (v) { return typeof v === "number"; }).slice(-365);
    var spot = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length * 1.25;
    if (!isFinite(spot)) throw new Error("inga priser");
    fyll(spot + fees, "Ifyllt med snittpriset i " + area + " de senaste 365 dagarna, " + Math.round(spot) + " öre/kWh inkl. moms, plus " + tal(fees) + " öre för nätavgift, energiskatt och påslag.");
  }).catch(function () { fyll(200, "Kunde inte hämta elpriset, så vi räknar med 2 kr/kWh."); });
  $("jf-el").addEventListener("input", function () { egetPris = true; $("jf-note").textContent = "Räknat med ditt eget elpris."; });
  $("jf-form").addEventListener("input", render);
  $("jf-form").addEventListener("submit", function (e) { e.preventDefault(); });

  var kr = function (v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; };
  var kr2 = function (v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr"; };
  function render() {
    var bilar = valda(), flera = bilar.length > 1;
    IDS.forEach(function (id, i) {
      var c = find($(id).value), k = $(id + "-bort");
      k.hidden = !c;
      k.setAttribute("aria-label", c ? "Ta bort " + window.voltladdName(c) : "Ta bort bil " + (i + 1));
    });
    $("jf-tom").hidden = flera; $("jf-ut").hidden = !flera;
    $("jf-val").hidden = !flera;
    if (!flera) return;
    if (!window.voltladdGiltiga($("jf-form"))) { $("jf-ut").hidden = true; return; }
    var mil = parseFloat($("jf-mil").value.replace(",", ".")), el = parseFloat($("jf-el").value.replace(",", "."));
    var use = function (c) { return c.mil * window.voltladdUse(kyla, c); };
    var perMil = function (c) { return c.mil / LOSS * el; };
    // [rubrik, värde, text, 1 = högst är bäst / -1 = lägst är bäst / 0 = inget är bäst]
    var delar = [
      ["Kostnad", [
        ["Per mil", perMil, kr2, -1],
        ["Per månad", function (c) { return perMil(c) * mil; }, kr, -1],
        ["Per år", function (c) { return perMil(c) * mil * 12; }, kr, -1],
        ["En kall månad, \u221210\u00a0°C", function (c) { return use(c) / kyla.loss * el * mil; }, kr, -1]
      ]],
      ["Räckvidd", [
        ["Blandad körning", function (c) { return c.kwh / c.mil; }, function (v) { return tal(v, 0) + "\u00a0mil"; }, 1],
        ["Vid \u221210\u00a0°C", function (c) { return c.kwh / use(c); }, function (v) { return tal(v, 0) + "\u00a0mil"; }, 1]
      ]],
      ["Batteri och laddning", [
        ["Batteri", function (c) { return c.kwh; }, function (v) { return tal(v) + "\u00a0kWh"; }, 0],
        ["Förbrukning per mil", function (c) { return c.mil; }, function (v) { return tal(v, 2) + "\u00a0kWh"; }, -1],
        ["Laddar hemma med högst", function (c) { return c.ac; }, function (v) { return tal(v) + "\u00a0kW"; }, 1],
        ["Snabbladdar 10–80\u00a0%", function (c) { return c.dc || null; }, function (v) { return v + "\u00a0min"; }, -1]
      ]]
    ];
    var t = $("jf-tabell"), ny = function (n, text, cls) { var e = document.createElement(n); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
    t.textContent = "";
    t.style.setProperty("--n", bilar.length);
    var rad = function (klass) { var r = ny("tr", "", klass); r.setAttribute("role", "row"); return r; }; // rollerna behövs när raderna är rutnät på mobilen
    var hr = rad(), hode = ny("thead"), hor = ny("td");
    hor.append(ny("span", "Uppgift", "visually-hidden")); hr.append(hor);
    bilar.forEach(function (c) {
      var th = ny("th"), a = ny("a", window.voltladdName(c, true)), mer = window.voltladdExtra(c);
      th.scope = "col"; th.setAttribute("role", "columnheader"); a.href = "ladda-" + c.id;
      if (c.bild) { var img = ny("img"); img.src = "bilder/" + c.bild + "-liten.webp"; img.alt = ""; img.width = 176; img.height = 73; th.append(img); }
      th.append(a); if (mer) th.append(ny("small", mer)); hr.append(th);
    });
    hode.append(hr); t.append(hode);
    delar.forEach(function (d) {
      var tb = ny("tbody"), rub = rad("jf-del"), rt = ny("th", d[0]);
      rt.colSpan = bilar.length + 1; rt.scope = "rowgroup"; rt.setAttribute("role", "rowheader"); rub.append(rt); tb.append(rub);
      d[1].forEach(function (r) {
        var tr = rad(), namn = ny("th", r[0]), v = bilar.map(r[1]), visat = v.map(function (x) { return x == null ? "Går inte" : r[2](x); });
        var finns = v.filter(function (x) { return x != null; }), bast = r[3] && Math[r[3] > 0 ? "max" : "min"].apply(null, finns);
        // Lika text är lika bra: ingen markeras när alla visar samma siffra.
        var basta = r[3] && r[2](bast), skiljer = visat.some(function (x) { return x !== visat[0]; });
        namn.scope = "row"; namn.setAttribute("role", "rowheader"); tr.append(namn);
        visat.forEach(function (x) {
          var td = ny("td", x); td.setAttribute("role", "cell");
          if (skiljer && x === basta) { td.className = "bast"; td.append(ny("span", ", bäst", "visually-hidden")); }
          tr.append(td);
        });
        tb.append(tr);
      });
      t.append(tb);
    });
    // Bilar som drar lika mycket delar på förstaplatsen.
    var ord = bilar.slice().sort(function (a, b) { return a.mil - b.mil; }), lag = ord[0], hog = ord[ord.length - 1], skillnad = (perMil(hog) - perMil(lag)) * mil * 12;
    var kort = function (c) { return window.voltladdName(c, true); }, ut = $("jf-svar"), b = ny("strong", "ca " + kr(Math.round(skillnad / 10) * 10));
    ut.textContent = "";
    if (skillnad < 50) ut.append("Bilarna kostar ungefär lika mycket att köra.");
    else ut.append(ord.filter(function (c) { return c.mil === lag.mil; }).map(kort).join(" och ") + " är billigast att köra, ", b, " mindre om året än " + kort(hog) + ".");
  }
  $("jf-dela").addEventListener("click", function () {
    var knapp = this, url = "https://www.elladda.nu/jamfor-elbilar" + location.hash, klar = function (t) { $("jf-delad").textContent = t; };
    if (navigator.share) { navigator.share({ title: "Jämför elbilar", url: url }).catch(function () {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { klar("Länken är kopierad."); }, function () { klar(url); }); else klar(url);
    knapp.focus();
  });
  spara();
  render();
})();
