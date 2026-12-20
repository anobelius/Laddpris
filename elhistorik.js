/* Elladd – sidan "Elpris historik".
 * Läser data/elpris.json (dygnets snittpris i öre/kWh exkl. moms per elområde,
 * uppdateras dagligen) och fyller på dagar som saknas direkt från API:t. */
(function () {
  "use strict";
  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var AREAS = ["SE1", "SE2", "SE3", "SE4"];
  var MON = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  var MONTHS = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
  var $ = function (id) { return document.getElementById(id); };
  var data = null;

  function addDays(iso, n) {
    var p = iso.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }
  function isoAt(i) { return addDays(data.start, i); }
  function today() {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  function hourNow() {
    return Number(new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  }
  function ore(v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0öre"; }
  function monthName(k) { return MONTHS[Number(k.slice(5)) - 1] + " " + k.slice(0, 4); }
  function settings() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {}; } catch (e) { return {}; }
  }

  // Hämta dagar som saknas i datafilen (om den inte hunnit uppdateras).
  function dayAvg(area, iso) {
    var url = API + iso.slice(0, 4) + "/" + iso.slice(5) + "_" + area + ".json";
    return fetch(url, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (rows) {
      if (!rows || !rows.length) return null;
      var s = 0, w = 0;
      rows.forEach(function (r) {
        var h = (new Date(r.time_end) - new Date(r.time_start)) / 3.6e6;
        s += Number(r.SEK_per_kWh) * 100 * h; w += h;
      });
      return w ? s / w : null;
    }).catch(function () { return null; });
  }
  function fillRecent() {
    var end = data.end, t = today(), jobs = [];
    var last = hourNow() >= 13 ? addDays(t, 1) : t; // morgondagens priser kommer ca kl. 13
    for (var i = 1; i <= 10; i++) {
      var iso = addDays(end, i);
      if (iso > last) break;
      jobs.push(iso);
    }
    if (!jobs.length) return Promise.resolve();
    return Promise.all(jobs.map(function (iso) {
      return Promise.all(AREAS.map(function (a) { return dayAvg(a, iso); }));
    })).then(function (res) {
      for (var j = 0; j < res.length; j++) {
        if (res[j].every(function (v) { return v == null; })) break; // imorgon före kl. 13
        AREAS.forEach(function (a, k) { data[a].push(res[j][k]); });
        data.end = jobs[j];
      }
    });
  }

  function agg(area, keyLen, vat) {
    var out = {}, order = [];
    data[area].forEach(function (v, i) {
      if (v == null) return;
      var k = isoAt(i).slice(0, keyLen);
      if (!out[k]) { out[k] = { s: 0, n: 0 }; order.push(k); }
      out[k].s += v * (vat ? 1.25 : 1); out[k].n++;
    });
    return order.map(function (k) { return { k: k, v: out[k].s / out[k].n }; });
  }

  function chart(el, items, label) {
    el.innerHTML = "";
    var vals = items.map(function (x) { return x.v; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    var floor = Math.min(0, min), span = (max - floor) || 1;
    var low = min + (max - min) / 3, high = min + (max - min) * 2 / 3;
    items.forEach(function (x, i) {
      var bar = document.createElement("div");
      bar.className = "bar " + (x.v <= low ? "low" : x.v >= high ? "high" : "mid");
      if (x.v === min || x.v === max) bar.classList.add("minmax");
      bar.tabIndex = 0;
      bar.title = x.title + " · " + ore(x.v) + "/kWh";
      var v = document.createElement("span"); v.className = "v"; v.textContent = Math.round(x.v);
      var col = document.createElement("div"); col.className = "col";
      col.style.height = Math.max(2, (x.v - floor) / span * 100) + "%";
      var l = document.createElement("span"); l.className = "h"; l.textContent = label(x, i);
      col.appendChild(v); // värdet precis ovanför stapeln
      bar.append(col, l);
      el.appendChild(bar);
    });
    var sc = el.parentNode;
    sc.classList.toggle("more", sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 4);
  }

  function pct(a, b) {
    var d = Math.round((a - b) / b * 100);
    if (d >= 100) return "ca " + (a / b).toLocaleString("sv-SE", { maximumFractionDigits: 1 }) + " gånger så högt som";
    return Math.abs(d) < 1 ? "ungefär samma som" : Math.abs(d) + " % " + (d < 0 ? "lägre än" : "högre än");
  }

  function render() {
    if (!data) return;
    var area = document.querySelector('input[name="area"]:checked').value;
    var vat = $("vat").checked;
    var f = vat ? 1.25 : 1;

    // Senaste 30 dagarna
    var arr = data[area], n = arr.length, days = [];
    for (var i = Math.max(0, n - 30); i < n; i++) if (arr[i] != null) days.push({ k: isoAt(i), v: arr[i] * f });
    days.forEach(function (d) {
      var p = d.k.split("-");
      d.title = Number(p[2]) + " " + MONTHS[Number(p[1]) - 1];
    });
    $("days-title").textContent = "Senaste 30 dagarna – " + area;
    var sum = days.reduce(function (s, d) { return s + d.v; }, 0);
    var dmin = days.reduce(function (b, d) { return d.v < b.v ? d : b; }, days[0]);
    var dmax = days.reduce(function (b, d) { return d.v > b.v ? d : b; }, days[0]);
    $("d-avg").textContent = ore(sum / days.length);
    $("d-min").textContent = ore(dmin.v); $("d-min-t").textContent = dmin.title;
    $("d-max").textContent = ore(dmax.v); $("d-max-t").textContent = dmax.title;
    chart($("days-chart"), days, function (x, i) {
      var day = Number(x.k.slice(8));
      return (i === days.length - 1 || (days.length - 1 - i) % 5 === 0) ? String(day) : "";
    });
    $("days-note").textContent = "Dygnets snittpris i öre/kWh " + (vat ? "inkl. moms" : "exkl. moms") +
      ", utan nätavgift, energiskatt och elhandlarens påslag." + (data.end > today() ? " Sista stapeln är imorgon." : "");

    // Månader
    var months = agg(area, 7, vat);
    // Innevarande månad, inte morgondagens om den hör till nästa månad.
    var tm = today().slice(0, 7), ci = months.length - 1;
    while (ci > 0 && months[ci].k > tm) ci--;
    var cur = months[ci], prev = months[ci - 1];
    var ly = months.filter(function (m) { return m.k === (Number(cur.k.slice(0, 4)) - 1) + cur.k.slice(4); })[0];
    var out = $("month-summary");
    out.textContent = "";
    var b = document.createElement("strong");
    b.textContent = ore(cur.v) + "/kWh";
    out.append("Hittills i " + MONTHS[Number(cur.k.slice(5)) - 1] + " är snittpriset i " + area + " ", b,
      (prev ? ", " + pct(cur.v, prev.v) + " " + MONTHS[Number(prev.k.slice(5)) - 1] : "") +
      (ly ? " och " + pct(cur.v, ly.v) + " " + monthName(ly.k) : "") + ".");
    $("months-title").textContent = "Snittpris per månad – " + area;
    var last24 = months.slice(-24).map(function (m) { m.title = monthName(m.k); return m; });
    chart($("months-chart"), last24, function (x) {
      var mo = Number(x.k.slice(5));
      return mo === 1 ? "jan " + x.k.slice(2, 4) : (mo % 3 === 1 ? MON[mo - 1] : "");
    });

    // Tabeller: alla områden, markera valt område
    var t = today();
    var all = {};
    AREAS.forEach(function (a) { all[a] = { m: agg(a, 7, vat), y: agg(a, 4, vat) }; });
    function rows(kind, from, to, tbodyId) {
      var list = all.SE3[kind].slice().reverse().slice(from, to);
      var tb = document.querySelector("#" + tbodyId + " tbody");
      if (!tb) return;
      tb.innerHTML = "";
      list.forEach(function (x) {
        var tr = document.createElement("tr");
        var td = document.createElement("td");
        var running = kind === "m" ? x.k >= t.slice(0, 7) : x.k >= t.slice(0, 4);
        td.textContent = (kind === "m" ? monthName(x.k) : x.k) + " ";
        if (running) { var so = document.createElement("span"); so.className = "sofar"; so.textContent = "(hittills)"; td.appendChild(so); }
        tr.appendChild(td);
        AREAS.forEach(function (a) {
          var c = document.createElement("td");
          c.setAttribute("data-a", a);
          var hit = all[a][kind].filter(function (y) { return y.k === x.k; })[0];
          c.textContent = hit ? Math.round(hit.v) : "–";
          tr.appendChild(c);
        });
        tb.appendChild(tr);
      });
    }
    rows("m", 0, 24, "months-table");
    rows("m", 24, 9999, "months-all");
    rows("y", 0, 99, "years-table");
    document.querySelectorAll(".hist-table [data-a]").forEach(function (c) {
      c.classList.toggle("sel", c.getAttribute("data-a") === area);
    });
    $("table-unit").textContent = "Öre/kWh " + (vat ? "inkl. moms" : "exkl. moms") + ", utan nätavgift, energiskatt och påslag.";
    var e = data.end.split("-").map(Number);
    $("hist-end").textContent = e[2] + " " + MONTHS[e[1] - 1] + " " + e[0];
    $("hist-end").setAttribute("datetime", data.end);
  }

  var saved = settings().area;
  if (AREAS.indexOf(saved) >= 0) document.querySelector('input[name="area"][value="' + saved + '"]').checked = true;
  $("hist-form").addEventListener("change", render);
  $("hist-form").addEventListener("submit", function (e) { e.preventDefault(); });

  fetch("data/elpris.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) { data = d; render(); return fillRecent(); })
    .then(render)
    .catch(function () { /* tabellerna i sidan visas ändå */ });
})();
