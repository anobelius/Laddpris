/* Elladda – sidan "Elprishistorik".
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
  function ore(v) { return (Math.round(v) + 0).toLocaleString("sv-SE") + "\u00a0öre"; }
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
    var t = today();
    data[area].forEach(function (v, i) {
      if (v == null || isoAt(i) > t) return; // morgondagens priser räknas inte in i "hittills"
      var k = isoAt(i).slice(0, keyLen);
      if (!out[k]) { out[k] = { s: 0, n: 0 }; order.push(k); }
      out[k].s += v * (vat ? 1.25 : 1); out[k].n++;
    });
    return order.map(function (k) { return { k: k, v: out[k].s / out[k].n }; });
  }

  // Samma utseende som prisgrafen på startsidan (prisgraf.js och .pg- i style.css): det senaste priset stort
  // överst, en lugn grå linje, grön prick för nu och bara siffran vid det högsta och lägsta.
  // Ritas i verklig pixelbredd så att texten håller storleken.
  var NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function niceStep(range) {
    var steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    for (var i = 0; i < steps.length; i++) if (range / steps[i] <= 3) return steps[i];
    return 2000;
  }
  function smooth(pts) {
    var d = "M" + pts[0][0] + "," + pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      var p0 = pts[i - 1], p1 = pts[i], mx = (p0[0] + p1[0]) / 2;
      d += "C" + mx + "," + p0[1] + " " + mx + "," + p1[1] + " " + p1[0] + "," + p1[1];
    }
    return d;
  }
  function chart(el, items, label, opt) {
    opt = opt || {};
    el._draw = function () { chart(el, items, label, opt); };
    el.innerHTML = "";
    var W = Math.max(260, Math.round(el.clientWidth)), H = W < 500 ? 210 : 240;
    var L = 6, R = 38, T = 24, B = 24, ph = H - T - B; // prisskalan står till höger
    var vals = items.map(function (x) { return x.v; }), n = vals.length;
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    var nowI = opt.future && n > 1 ? n - 2 : n - 1;
    var core = vals.slice(0, nowI + 1); // högst och lägst utan morgondagen
    var step = niceStep(Math.max(max, 0) - Math.min(min, 0) || 1);
    var lo = Math.min(0, Math.floor(min / step) * step), hi = Math.max(step, Math.ceil(max / step) * step);
    var y = function (v) { return T + ph * (hi - v) / (hi - lo); };
    var x = function (i) { return L + (W - L - R) * (n === 1 ? .5 : i / (n - 1)); };
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, role: "img", tabindex: "0", "aria-label": (opt.label || "Elpris") + ". Bläddra med piltangenterna." });

    var grid = svgEl("g", { "class": "pg-grid" });
    for (var g = lo; g <= hi + 1e-9; g += step) {
      grid.append(svgEl("line", { x1: L, x2: W - R, y1: y(g), y2: y(g), "class": g === 0 ? "pg-zero" : "" }),
        svgEl("text", { x: W, y: y(g) + 4, "text-anchor": "end" }, g));
    }
    svg.appendChild(grid);

    var pts = items.map(function (it, i) { return [x(i), y(it.v)]; });
    // Rita bara fram linjen vid första visningen eller nytt elområde – inte när grafen ritas om.
    var plot = svgEl("g", { "class": "pg-plot" + (el._key !== opt.key ? " pg-anim" : "") });
    el._key = opt.key;
    if (nowI > 0) plot.appendChild(svgEl("path", { d: smooth(pts.slice(0, nowI + 1)), "class": "pg-line pg-line-grey" }));
    if (nowI < n - 1) plot.appendChild(svgEl("path", { d: smooth(pts.slice(nowI)), "class": "pg-line pg-line-grey pg-dash" }));
    svg.appendChild(plot);
    svg.appendChild(svgEl("circle", { cx: pts[nowI][0], cy: pts[nowI][1], r: 4.5, "class": "pg-dot" }));

    var iMax = core.indexOf(Math.max.apply(null, core)), iMin = core.lastIndexOf(Math.min.apply(null, core));
    if (iMin !== iMax) [[iMin, 17], [iMax, -10]].forEach(function (m) {
      var px = pts[m[0]][0], py = pts[m[0]][1], tx = Math.max(L + 10, Math.min(W - R - 12, px)), ty = py + m[1];
      if (m[1] > 0 && ty > T + ph - 3) ty = py - 10; // nära botten: siffran ovanför i stället
      if (m[0] !== nowI) svg.appendChild(svgEl("circle", { cx: px, cy: py, r: 3, "class": "pg-mm-dot" }));
      svg.appendChild(svgEl("text", { x: tx, y: ty, "text-anchor": "middle", "class": "pg-mm" }, Math.round(items[m[0]].v)));
    });

    var axis = svgEl("g", { "class": "pg-axis" });
    var lastRight = -1e9, endLeft = W;
    var lastLabel = label(items[n - 1], n - 1);
    if (lastLabel) endLeft = x(n - 1) - lastLabel.length * 6.4 - 8;
    items.forEach(function (it, i) {
      var t = label(it, i);
      if (!t) return;
      var anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
      var w = t.length * 6.4, left = anchor === "start" ? x(i) : anchor === "end" ? x(i) - w : x(i) - w / 2;
      if (i < n - 1 && (left < lastRight + 8 || left + w > endLeft)) return; // krockar
      lastRight = left + w;
      axis.appendChild(svgEl("text", { x: x(i), y: H - 6, "text-anchor": anchor }, t));
    });
    svg.appendChild(axis);

    // Visare som följer fingret/musen. Priset och dagen visas i rubriken.
    var cursor = svgEl("line", { y1: T, y2: T + ph, "class": "pg-guide", visibility: "hidden" });
    var cdot = svgEl("circle", { r: 5, "class": "pg-mark", visibility: "hidden" });
    svg.append(cursor, cdot);
    var head = document.createElement("p"), hk = document.createElement("span"), hv = document.createElement("strong");
    head.className = "pg-head";
    head.append(hk, hv);
    el.append(head, svg);
    function setHead(name, v) { hk.textContent = name; hv.textContent = ore(v); }
    function hide() {
      valt = -1;
      setHead(opt.now(items[nowI]), items[nowI].v);
      cursor.setAttribute("visibility", "hidden"); cdot.setAttribute("visibility", "hidden");
    }
    hide();
    var valt = -1; // punkten som visas, -1 när ingen är vald
    function show(clientX) {
      var r = svg.getBoundingClientRect();
      var px = (clientX - r.left) * W / r.width;
      visa(Math.round((px - L) / (W - L - R) * (n - 1)));
    }
    function visa(i) {
      i = valt = Math.max(0, Math.min(n - 1, i));
      cursor.setAttribute("x1", pts[i][0]); cursor.setAttribute("x2", pts[i][0]);
      cdot.setAttribute("cx", pts[i][0]); cdot.setAttribute("cy", pts[i][1]);
      cursor.setAttribute("visibility", "visible"); cdot.setAttribute("visibility", "visible");
      var name = items[i].title + (i > nowI ? " (imorgon)" : "");
      setHead(name.charAt(0).toUpperCase() + name.slice(1), items[i].v);
    }
    svg.addEventListener("pointermove", function (e) { show(e.clientX); });
    svg.addEventListener("pointerdown", function (e) { show(e.clientX); });
    svg.addEventListener("pointerleave", hide); // även när fingret släpper
    svg.addEventListener("pointercancel", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        head.setAttribute("aria-live", "polite"); // läs upp priset, men bara när man bläddrar med tangenterna
        visa(valt < 0 ? nowI : valt + (e.key === "ArrowRight" ? 1 : -1));
      } else if (e.key === "Escape") hide();
    });
    el._w = el.clientWidth;
  }
  var resizeT;
  window.addEventListener("resize", function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () {
      // I mobilen skickas resize när adressfältet visas/döljs vid scroll – rita bara om när bredden ändrats.
      ["days-chart", "months-chart"].forEach(function (k) {
        var e = $(k);
        if (e && e._draw && Math.abs(e.clientWidth - e._w) > 2) e._draw();
      });
    }, 150);
  });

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
    // 30 dagar till och med idag; morgondagen visas streckad i diagrammet men räknas inte in i snittet.
    // Per område: morgondagen kan saknas i ett av dem.
    var arr = data[area], n = arr.length, days = [], idag = today();
    var sist = Math.min(n - 1, Math.round((Date.parse(idag) - Date.parse(data.start)) / 864e5));
    for (var i = Math.max(0, sist - 29); i < Math.min(n, sist + 2); i++) if (arr[i] != null) days.push({ k: isoAt(i), v: arr[i] * f });
    var future = days.length > 1 && days[days.length - 1].k > idag;
    days.forEach(function (d) {
      var p = d.k.split("-");
      d.title = Number(p[2]) + " " + MONTHS[Number(p[1]) - 1];
    });
    $("days-title").textContent = "Senaste 30 dagarna – " + area;
    var past = future ? days.slice(0, -1) : days;
    var sum = past.reduce(function (s, d) { return s + d.v; }, 0);
    var dmin = past.reduce(function (b, d) { return d.v < b.v ? d : b; }, past[0]);
    var dmax = past.reduce(function (b, d) { return d.v > b.v ? d : b; }, past[0]);
    $("d-avg").textContent = ore(sum / past.length);
    $("d-min").textContent = ore(dmin.v); $("d-min-t").textContent = dmin.title;
    $("d-max").textContent = ore(dmax.v); $("d-max-t").textContent = dmax.title;
    chart($("days-chart"), days, function (x, i) {
      var p = x.k.split("-"), day = Number(p[2]);
      if (i === days.length - 1) return future ? "imorgon" : day + " " + MON[Number(p[1]) - 1];
      if (future && i === days.length - 2) return "";
      return (days.length - 1 - i) % 6 === 0 ? (day <= 6 ? day + " " + MON[Number(p[1]) - 1] : String(day)) : "";
    }, { future: future, key: area, label: "Dygnets snittpris i " + area + " de senaste 30 dagarna", now: function (d) { return d.k === today() ? "Idag" : d.title; } });
    $("days-note").textContent = "Dygnets snittpris i öre/kWh " + (vat ? "inkl. moms" : "exkl. moms") +
      ", utan nätavgift, energiskatt och elhandlarens påslag. Snittet gäller " + past[0].title + "–" + past[past.length - 1].title + "." +
      (future ? " Streckad sista bit: imorgon, som inte är inräknad." : "");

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
    chart($("months-chart"), last24, function (x, i) {
      var mo = Number(x.k.slice(5));
      if (i === last24.length - 1) return MON[mo - 1] + " " + x.k.slice(2, 4);
      return mo === 1 ? "jan " + x.k.slice(2, 4) : (mo % 3 === 1 ? MON[mo - 1] : "");
    }, { key: area, label: "Snittpris per månad i " + area + " de senaste två åren", now: function (m) { var t = MONTHS[Number(m.k.slice(5)) - 1]; return t.charAt(0).toUpperCase() + t.slice(1) + (m.k === tm ? " hittills" : ""); } });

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
    // Dag för dag, samma dagar som i grafen.
    var dt = document.querySelector("#days-table tbody");
    dt.innerHTML = "";
    days.slice().reverse().forEach(function (d) {
      var tr = document.createElement("tr"), td = document.createElement("td"), nr = Math.round((Date.parse(d.k) - Date.parse(data.start)) / 864e5);
      td.textContent = d.title + (d.k > t ? " (imorgon)" : "");
      tr.appendChild(td);
      AREAS.forEach(function (a) {
        var c = document.createElement("td"), v = data[a][nr];
        c.setAttribute("data-a", a);
        c.textContent = v == null ? "–" : Math.round(v * f) + 0;
        tr.appendChild(c);
      });
      dt.appendChild(tr);
    });
    $("days-unit").textContent = "Öre/kWh " + (vat ? "inkl. moms" : "exkl. moms") + ", utan nätavgift, energiskatt och påslag.";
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

  // En länk som gäller ett visst område (?omrade=SE4) går före det sparade valet, men ändrar det inte.
  var linked = (/[?&]omrade=(SE[1-4])\b/.exec(location.search) || [])[1];
  var saved = linked || settings().area;
  if (AREAS.indexOf(saved) >= 0) document.querySelector('input[name="area"][value="' + saved + '"]').checked = true;
  $("hist-form").addEventListener("change", render);
  $("hist-form").addEventListener("submit", function (e) { e.preventDefault(); });

  // Utan prisfilen finns bara tabellerna som ligger i sidan: säg det, och lås det som då inte går att ändra.
  function fel(pa) {
    $("vat").disabled = pa;
    document.querySelectorAll('input[name="area"]').forEach(function (i) { i.disabled = pa; });
    if (!pa) return;
    var not = $("days-note"), igen = document.createElement("button");
    $("days-title").textContent = "Senaste 30 dagarna";
    $("months-title").textContent = "Snittpris per månad";
    not.textContent = "Elpriserna kunde inte hämtas just nu, så graferna visas inte. Tabellerna längre ner visar priser inkl. moms till och med " + $("hist-end").textContent + ". ";
    igen.type = "button"; igen.className = "link-btn"; igen.textContent = "Försök igen";
    igen.addEventListener("click", hamta);
    not.append(igen);
  }
  function hamta() {
    fetch("data/elpris.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) { data = d; fel(false); render(); return fillRecent().then(render); })
      .catch(function () { if (!data) fel(true); });
  }
  hamta();
})();
