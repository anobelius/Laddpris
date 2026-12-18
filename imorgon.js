/* Voltladd – sidan "Elpris imorgon".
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

  function ore(v) { return Math.round(v * 100).toLocaleString("sv-SE") + "\u00a0öre"; }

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
      if (!map[k]) { map[k] = { hour: r.time_start.slice(11, 13), sum: 0, n: 0 }; order.push(k); }
      map[k].sum += Number(r.SEK_per_kWh) * (vat ? 1.25 : 1);
      map[k].n += 1;
    });
    return order.map(function (k) { return { hour: map[k].hour, price: map[k].sum / map[k].n }; });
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

  function hourLabel(h) {
    var next = (Number(h) + 1) % 24;
    return h + "–" + String(next).padStart(2, "0");
  }

  // Svag toning i högerkanten när diagrammet går att svepa åt höger.
  function scrollHint(el) {
    if (!el) return;
    var upd = function () { el.classList.toggle("more", el.scrollLeft + el.clientWidth < el.scrollWidth - 4); };
    if (!el._hint) { el._hint = true; el.addEventListener("scroll", upd, { passive: true }); window.addEventListener("resize", upd); }
    upd();
  }

  var shownArea = null;
  function render() {
    var area = currentArea();
    var vat = $("vat").checked;
    var today = stockholmDate(new Date());
    var tomorrow = addDays(today, 1);
    saveArea(area);
    $("status").textContent = "Hämtar elpriser…";
    $("status").classList.remove("error");

    var token = render.token = (render.token || 0) + 1;
    Promise.all([fetchDay(area, tomorrow), fetchDay(area, today)]).then(function (res) {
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
      var cheap = sorted.slice(0, 3), dear = sorted.slice(-3);

      $("day-title").textContent = (rowsT ? "Elpris imorgon, " : "Elpris idag, ") + longDate(showing) + " – " + area + " " + CITY[area];
      $("pending").hidden = !!rowsT;
      if (!rowsT) {
        var hr = +new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date());
        $("pending").textContent = hr >= 13
          ? "Morgondagens priser har inte kommit än – de brukar publiceras strax efter kl. 13 men kan dröja ibland. Sidan uppdateras automatiskt. Så länge visas dagens priser."
          : "Morgondagens priser är inte publicerade än – de kommer vanligtvis strax efter kl. 13. Så länge visas dagens priser.";
      }
      $("s-min").textContent = ore(min.price);
      $("s-min-t").textContent = "kl. " + hourLabel(min.hour);
      $("s-avg").textContent = ore(a);
      $("s-max").textContent = ore(max.price);
      $("s-max-t").textContent = "kl. " + hourLabel(max.hour);

      // Jämförelse med idag
      var cmp = $("compare-today");
      cmp.textContent = "";
      if (rowsT && rowsI) {
        var diff = a - avg(hourly(rowsI, vat));
        var pct = Math.round(Math.abs(diff) / Math.abs(avg(hourly(rowsI, vat)) || 1) * 100);
        var b = document.createElement("strong");
        b.textContent = Math.abs(Math.round(diff * 100)) + " öre " + (diff < 0 ? "billigare" : "dyrare") + " per kWh";
        if (Math.abs(diff) < 0.005) {
          cmp.textContent = "Snittpriset imorgon är ungefär detsamma som idag.";
        } else {
          cmp.append("Snittpriset imorgon är ", b, " än idag" + (pct ? " (" + pct + " %)" : "") + ".");
        }
      }

      // Diagram
      var chart = $("chart");
      chart.innerHTML = "";
      var floor = Math.min(0, min.price);
      var span = (max.price - floor) || 1;
      var low = min.price + (max.price - min.price) / 3, high = min.price + (max.price - min.price) * 2 / 3;
      hours.forEach(function (h, i) {
        var bar = document.createElement("div");
        bar.className = "bar " + (h.price <= low ? "low" : h.price >= high ? "high" : "mid");
        bar.style.setProperty("--i", i);
        if (h === min || h === max) bar.classList.add("minmax");
        bar.tabIndex = 0;
        bar.title = hourLabel(h.hour) + " · " + ore(h.price) + "/kWh";
        var v = document.createElement("span"); v.className = "v"; v.textContent = Math.round(h.price * 100);
        var col = document.createElement("div"); col.className = "col";
        col.style.height = Math.max(2, (h.price - floor) / span * 100) + "%";
        var l = document.createElement("span"); l.className = "h"; l.textContent = Number(h.hour) % 3 === 0 ? h.hour : "";
        bar.append(v, col, l);
        chart.appendChild(bar);
      });
      scrollHint(chart.parentNode);
      // Staplarna växer fram när man byter elområde.
      if (shownArea !== area) {
        shownArea = area;
        chart.classList.remove("grow");
        void chart.offsetWidth;
        chart.classList.add("grow");
        clearTimeout(render.t);
        render.t = setTimeout(function () { chart.classList.remove("grow"); }, 1400);
      }

      // Tabell
      var tbody = $("hour-rows");
      tbody.innerHTML = "";
      hours.forEach(function (h) {
        var tr = document.createElement("tr");
        if (cheap.indexOf(h) >= 0) tr.className = "row-low";
        if (dear.indexOf(h) >= 0) tr.className = "row-high";
        var t = document.createElement("td"); t.textContent = hourLabel(h.hour);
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
        ", utan nätavgift och energiskatt. Grönt = dygnets 3 billigaste timmar, rött = de 3 dyraste." +
        (quarter ? " Elpriset sätts per kvart – tabellen visar timmens medelpris." : "");

      renderAreas(showing, vat);
    }).catch(function (err) {
      if (token !== render.token) return;
      $("status").textContent = "Kunde inte hämta elpriserna just nu (" + err.message + "). Försök igen om en stund.";
      $("status").classList.add("error");
    });
  }

  function renderAreas(iso, vat) {
    var wrap = $("area-avg");
    Promise.all(AREAS.map(function (a) {
      return fetchDay(a, iso).catch(function () { return null; });
    })).then(function (all) {
      wrap.innerHTML = "";
      all.forEach(function (rows, i) {
        var a = AREAS[i];
        var link = document.createElement("a");
        link.className = "area-card" + (a === currentArea() ? " current" : "");
        link.href = "elpris-" + a.toLowerCase() + ".html";
        var s = document.createElement("strong"); s.textContent = a;
        var c = document.createElement("span"); c.textContent = CITIES[a];
        var p = document.createElement("small");
        p.textContent = rows ? "Snitt " + ore(avg(hourly(rows, vat))) : "–";
        link.append(s, c, p);
        wrap.appendChild(link);
      });
    });
  }

  // Förval: elområde från kalkylatorn
  var saved = settings().area;
  if (AREAS.indexOf(saved) >= 0) {
    document.querySelector('input[name="area"][value="' + saved + '"]').checked = true;
  }
  $("prices-form").addEventListener("change", render);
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
