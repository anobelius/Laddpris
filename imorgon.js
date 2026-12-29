/* Elladda – sidan "Elpris imorgon".
 * Visar morgondagens elpriser per timme för valt elområde och jämför elområdena.
 * Innan morgondagens priser är publicerade (runt kl. 13) visas dagens priser. */
(function () {
  "use strict";

  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1"; // delas med kalkylatorn
  var AREAS = ["SE1", "SE2", "SE3", "SE4"];
  var CITY = { SE1: "Luleå och Kiruna", SE2: "Sundsvall och Umeå", SE3: "Stockholm och Göteborg", SE4: "Malmö och Helsingborg" };
  var CITIES = { SE1: "Luleå, Kiruna", SE2: "Sundsvall, Umeå", SE3: "Stockholm, Göteborg", SE4: "Malmö, Helsingborg" };

  var $ = function (id) { return document.getElementById(id); };
  var cache = {};

  function stockholmDate(d) {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
    }).format(d);
  }

  function addDays(iso, n) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }

  function longDate(iso) {
    var p = iso.split("-").map(Number);
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "UTC", weekday: "long", day: "numeric", month: "long"
    }).format(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)));
  }

  function ore(v) { return (Math.round(v * 100) + 0).toLocaleString("sv-SE") + "\u00a0öre"; }

  function fetchDay(area, iso) {
    var url = API + iso.slice(0, 4) + "/" + iso.slice(5) + "_" + area + ".json";
    if (!cache[url]) {
      cache[url] = fetch(url, { cache: "no-cache" }).then(function (res) {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      }).catch(function (e) { delete cache[url]; throw e; });
    }
    return cache[url];
  }

  // Slår ihop kvarts- eller timpriser till 24 timmar (medelpris per timme).
  function hourly(rows, vat) {
    var map = {}, order = [];
    rows.forEach(function (r) {
      var k = r.time_start.slice(0, 13) + r.time_start.slice(19); // tidszon med, se app.js
      if (!map[k]) { map[k] = { rows: [], sum: 0, n: 0 }; order.push(k); }
      map[k].rows.push(r);
      map[k].sum += Number(r.SEK_per_kWh) * (vat ? 1.25 : 1);
      map[k].n += 1;
    });
    // Klockslagen tas från raderna: när klockan ställs om i mars är det 01–03, och i oktober finns kl. 02 två gånger.
    return order.map(function (k) {
      var x = map[k].rows, kl = x[0].time_start.slice(11, 13);
      var dubbel = order.filter(function (o) { return map[o].rows[0].time_start.slice(11, 13) === kl; }).length > 1;
      return { rows: x, price: map[k].sum / map[k].n, label: x[0].time_start.slice(11, 16) + "–" + (dubbel ? String(+kl + 1).padStart(2, "0") + ":00" : x[x.length - 1].time_end.slice(11, 16)) + (dubbel ? tidNamn(x[0].time_start) : "") };
    });
  }

  function avg(list) {
    return list.reduce(function (a, h) { return a + h.price; }, 0) / list.length;
  }

  function settings() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { return {}; }
  }

  function saveArea(area) {
    try {
      var s = settings();
      s.area = area;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch (e) { /* privat läge */ }
  }

  function currentArea() {
    return document.querySelector('input[name="area"]:checked').value;
  }

  // " (sommartid)" eller " (vintertid)", för klockslagen som finns två gånger i oktober.
  function tidNamn(iso) { return /\+02:00$/.test(iso) ? " (sommartid)" : " (vintertid)"; }
  function dubbelTid(rows, iso) { return rows.filter(function (r) { return r.time_start.slice(0, 19) === iso.slice(0, 19); }).length > 1 ? tidNamn(iso) : ""; }

  // Tar bort priserna från sidan när de inte gäller det valda området.
  function tomt(area) {
    shownArea = null;
    $("day-title").textContent = "Elpris – " + area + " " + CITY[area];
    ["s-min", "s-avg", "s-max"].forEach(function (id) { $(id).textContent = "–"; });
    ["s-min-t", "s-max-t", "compare-today", "chart", "hour-rows", "table-note"].forEach(function (id) { $(id).textContent = ""; });
    $("best-window").hidden = $("pending").hidden = true;
  }
  var shownArea = null, linked = null;
  function render() {
    var area = currentArea();
    var vat = $("vat").checked;
    var today = stockholmDate(new Date());
    var tomorrow = addDays(today, 1);
    // Det visade området följer med till kalkylatorn, men sparas bara när man själv har valt det.
    document.querySelectorAll('a[href="./"], a[href^="./#omr="]').forEach(function (a) { a.setAttribute("href", area === settings().area ? "./" : "./#omr=" + area); });
    $("status").textContent = "Hämtar elpriser…";
    $("status").classList.remove("error");

    var token = render.token = (render.token || 0) + 1;
    // Nytt område och långsamt nät: det förra områdets priser får inte stå kvar.
    if (shownArea && shownArea !== area) setTimeout(function () { if (token === render.token && shownArea !== area) tomt(area); }, 600);
    // Morgondagens priser publiceras runt kl. 13: fråga inte innan kl. 12 (det ger bara 404-fel).
    var hourNow = +new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date());
    // Går morgondagens priser inte att hämta visas dagens i stället för ett fel.
    var askTomorrow = hourNow >= 12 ? fetchDay(area, tomorrow).catch(function () { return null; }) : Promise.resolve(null);
    Promise.all([askTomorrow, fetchDay(area, today)]).then(function (res) {
      if (token !== render.token) return; // ett nyare val hann före
      var rowsT = res[0], rowsI = res[1];
      var showing = rowsT ? tomorrow : today;
      var rows = rowsT || rowsI;
      if (!rows) throw new Error("inga priser");
      $("status").textContent = "";

      var hours = hourly(rows, vat);
      var a = avg(hours);
      var sorted = hours.slice().sort(function (x, y) { return x.price - y.price; });
      var min = sorted[0], max = sorted[sorted.length - 1];

      var ld = longDate(showing);
      $("day-title").textContent = (rowsT ? ld.charAt(0).toUpperCase() + ld.slice(1) : "Idag, " + ld) + " – " + area + " " + CITY[area];
      $("pending").hidden = !!rowsT;
      if (!rowsT) {
        var hr = +new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date());
        $("pending").textContent = hr >= 13
          ? "Morgondagens priser har inte kommit än – de brukar publiceras strax efter kl. 13 men kan dröja ibland. Sidan uppdateras automatiskt. Så länge visas dagens priser."
          : "Morgondagens priser är inte publicerade än – de kommer vanligtvis strax efter kl. 13. Så länge visas dagens priser.";
      }
      // Lägst och högst per kvart, som på startsidan och i grafen. Tabellen visar timmarnas medelpris.
      var q = rows.map(function (r) { return { price: Number(r.SEK_per_kWh) * (vat ? 1.25 : 1), t: r.time_start.slice(11, 16) + "–" + r.time_end.slice(11, 16) }; });
      var qMin = q.reduce(function (b, p) { return p.price < b.price ? p : b; }), qMax = q.reduce(function (b, p) { return p.price > b.price ? p : b; });
      $("s-min").textContent = ore(qMin.price);
      $("s-min-t").textContent = qMin.t;
      $("s-avg").textContent = ore(a);
      $("s-max").textContent = ore(qMax.price);
      $("s-max-t").textContent = qMax.t;

      // Jämförelse med idag
      var cmp = $("compare-today");
      cmp.textContent = "";
      if (rowsT && rowsI) {
        // Skillnaden mellan de avrundade snittpriserna (106 och 142 öre ger 36 öre), som på övriga sidor.
        var diff = (Math.round(a * 100) - Math.round(avg(hourly(rowsI, vat)) * 100)) / 100;
        // Procenten räknas på de oavrundade snitten, så att den blir densamma med och utan moms.
        // Nära noll (under 5 öre utan moms) eller vid minuspris säger procent ingenting: då visas bara öre.
        var base = avg(hourly(rowsI, false));
        var pct = base < 0.05 ? 0 : Math.round(Math.abs(avg(hourly(rowsT, false)) / base - 1) * 100);
        var b = document.createElement("strong");
        b.textContent = Math.abs(Math.round(diff * 100)) + " öre " + (diff < 0 ? "billigare" : "dyrare") + " per kWh";
        if (Math.abs(diff) < 0.005) {
          cmp.textContent = "Snittpriset imorgon är ungefär detsamma som idag.";
        } else {
          cmp.append("Snittpriset imorgon är ", b, " än idag" + (pct ? " (" + pct + " %)" : "") + ".");
        }
      }

      // Billigaste 4 timmarna i följd (räcker ofta för en vanlig dags körning). Bara för imorgon.
      var bw = $("best-window"), best = null;
      // Starten kan ligga på vilken kvart som helst, som på startsidan.
      if (rowsT) {
        var per4 = Math.round(4 * 3.6e6 / (new Date(rows[0].time_end) - new Date(rows[0].time_start)));
        for (var k = 0; k + per4 <= rows.length; k++) {
          var sum4 = 0;
          for (var j = k; j < k + per4; j++) sum4 += q[j].price;
          if (!best || sum4 / per4 < best.snitt - 1e-9) best = { k: k, snitt: sum4 / per4, start: new Date(rows[k].time_start), end: new Date(rows[k + per4 - 1].time_end),
            txt: rows[k].time_start.slice(11, 16) + dubbelTid(rows, rows[k].time_start) + "–" + rows[k + per4 - 1].time_end.slice(11, 16) };
        }
      }
      bw.textContent = "";
      bw.hidden = !best;
      if (best) {
        var bb = document.createElement("strong");
        bb.textContent = "kl. " + best.txt;
        bw.append("Billigast att ladda 4 timmar i följd: ", bb, ", i snitt " + ore(best.snitt) + "/kWh. Tiden är markerad i diagrammet och tabellen.");
      }

      // Diagram: samma graf som på startsidan, exakt kvartspris när man drar över grafen.
      var pts = rows.map(function (r) {
        return { start: new Date(r.time_start), end: new Date(r.time_end), price: Number(r.SEK_per_kWh) * (vat ? 1.25 : 1) };
      });
      // Den del av timmen som ligger i den billigaste tiden: "hel", "01:45–02:00" eller null.
      var iBest = function (k) {
        var del = hours[k].rows;
        var med = del.filter(function (r) { return new Date(r.time_start) >= best.start && new Date(r.time_end) <= best.end; });
        return !med.length ? null : med.length === del.length ? "hel" : med[0].time_start.slice(11, 16) + "–" + med[med.length - 1].time_end.slice(11, 16);
      };
      if (window.Prisgraf) {
        window.Prisgraf($("chart"), pts, {
          now: showing === today ? Date.now() : null,
          best: best && { start: best.start, end: best.end },
          animate: shownArea !== area,
          label: "Linjediagram med elpriset " + (showing === today ? "idag" : "imorgon") + ", från " + ore(qMin.price) + " till " + ore(qMax.price) + " per kWh"
        });
      }
      shownArea = area;

      // Tabell (staplarnas längd räknas från 0, eller från lägsta priset om det är negativt)
      var floor = Math.min(0, min.price);
      var span = (max.price - floor) || 1;
      var tbody = $("hour-rows");
      tbody.innerHTML = "";
      hours.forEach(function (h) {
        var tr = document.createElement("tr");
        var hi = hours.indexOf(h);
        var t = document.createElement("td"), del = best && iBest(hi); t.textContent = h.label;
        if (del) tr.classList.add("row-best");
        if (del && del !== "hel") { // bara en del av timmen
          var kl = document.createElement("small");
          kl.textContent = "Billigast " + del;
          t.append(kl);
        }
        var p = document.createElement("td"); p.textContent = ore(h.price);
        var barTd = document.createElement("td"); barTd.className = "bar-cell";
        var i = document.createElement("i");
        i.style.width = Math.max(2, (h.price - floor) / span * 100) + "%";
        barTd.appendChild(i);
        tr.append(t, p, barTd);
        tbody.appendChild(tr);
      });
      var quarter = rows.length > 30;
      $("table-note").textContent = "Pris i öre/kWh " + (vat ? "inkl. moms" : "exkl. moms") +
        ", utan nätavgift, energiskatt och påslag." +
        (best ? " Gröna rader ligger i den billigaste tiden, kl. " + best.txt + "." : "") +
        (quarter ? " Elpriset sätts per kvart – tabellen visar timmens medelpris." : "");

    }).catch(function (err) {
      if (token !== render.token) return;
      if (shownArea !== area) tomt(area);
      var igen = document.createElement("button");
      igen.type = "button"; igen.className = "link-btn"; igen.textContent = "Försök igen";
      igen.addEventListener("click", render);
      $("status").textContent = "Kunde inte hämta elpriserna för " + area + " just nu (" + err.message + "). ";
      $("status").append(igen);
      $("status").classList.add("error");
    });
  }

  // Förval: elområde från kalkylatorn
  // En länk som gäller ett visst område (?omrade=SE4) går före det sparade valet, men ändrar det inte.
  linked = (/[?&]omrade=(SE[1-4])\b/.exec(location.search) || [])[1];
  var saved = linked || settings().area;
  if (AREAS.indexOf(saved) >= 0) {
    document.querySelector('input[name="area"][value="' + saved + '"]').checked = true;
  }
  $("prices-form").addEventListener("change", function (e) {
    if (e.target.name === "area") { linked = null; saveArea(currentArea()); } // bara ett eget val sparas
    render();
  });
  $("prices-form").addEventListener("submit", function (e) { e.preventDefault(); });

  render();
  // Ladda om automatiskt när morgondagens priser kan ha kommit.
  // Byt dag efter midnatt, och hämta igen när morgondagens priser kan ha kommit.
  var shownFor = stockholmDate(new Date()), lastFetch = Date.now();
  function tick() {
    var today = stockholmDate(new Date());
    if (today !== shownFor || (!$("pending").hidden && Date.now() - lastFetch > 10 * 60 * 1000)) {
      shownFor = today; lastFetch = Date.now(); cache = {}; render();
    }
  }
  setInterval(tick, 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) tick(); });
})();
