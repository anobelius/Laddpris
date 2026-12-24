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

  // Linjediagram med tonad yta (SVG, ritas i verklig pixelbredd så att texten håller storleken).
  var NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function niceStep(span) {
    var raw = span / 4, pow = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / pow;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * pow;
  }
  function smooth(pts) {
    var d = "M" + pts[0][0] + "," + pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      var p0 = pts[i - 1], p1 = pts[i], mx = (p0[0] + p1[0]) / 2;
      d += "C" + mx + "," + p0[1] + " " + mx + "," + p1[1] + " " + p1[0] + "," + p1[1];
    }
    return d;
  }
  var gid = 0;
  function chart(el, items, label, opt) {
    opt = opt || {};
    el._draw = function () { chart(el, items, label, opt); };
    el.innerHTML = "";
    var W = Math.max(260, Math.round(el.clientWidth)), H = Math.round(Math.min(260, Math.max(210, W * .4)));
    var PL = 30, PR = 8, PT = 26, PB = 40;
    var vals = items.map(function (x) { return x.v; }), n = vals.length;
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    var core = opt.future && n > 1 ? vals.slice(0, -1) : vals; // snitt, högst och lägst utan morgondagen
    var avg = core.reduce(function (s, v) { return s + v; }, 0) / core.length;
    var cMin = Math.min.apply(null, core), cMax = Math.max.apply(null, core);
    var step = niceStep(Math.max(max - Math.min(0, min), 1));
    var lo = Math.min(0, Math.floor(min / step) * step), hi = Math.ceil(max / step) * step;
    if (hi === max) hi += step / 2;
    var y = function (v) { return PT + (H - PT - PB) * (1 - (v - lo) / (hi - lo)); };
    var x = function (i) { return PL + (W - PL - PR) * (n === 1 ? .5 : i / (n - 1)); };
    var id = "g" + (++gid);
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, "class": "lchart", "aria-hidden": "true" });
    var defs = svgEl("defs", {});
    var grad = svgEl("linearGradient", { id: id, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(svgEl("stop", { offset: 0, "class": "lc-a0" }), svgEl("stop", { offset: 1, "class": "lc-a1" }));
    defs.appendChild(grad); svg.appendChild(defs);

    for (var g = lo; g <= hi + 1e-9; g += step) {
      var gy = y(g);
      svg.appendChild(svgEl("line", { x1: PL, x2: W - PR, y1: gy, y2: gy, "class": g === 0 ? "lc-base" : "lc-grid" }));
      svg.appendChild(svgEl("text", { x: PL - 6, y: gy + 3.5, "class": "lc-ax", "text-anchor": "end" }, Math.round(g)));
    }

    var pts = items.map(function (it, i) { return [x(i), y(it.v)]; });
    var base = y(Math.max(lo, 0));
    // Tona bara in vid första visningen eller nytt elområde – inte när grafen ritas om.
    var anim = el._key !== opt.key;
    el._key = opt.key;
    var plot = svgEl("g", { "class": "lc-plot" + (anim ? " lc-anim" : "") });
    plot.appendChild(svgEl("path", { d: smooth(pts) + "L" + pts[n - 1][0] + "," + base + "L" + pts[0][0] + "," + base + "Z", fill: "url(#" + id + ")" }));
    var main = opt.future ? pts.slice(0, -1) : pts;
    if (main.length > 1) plot.appendChild(svgEl("path", { d: smooth(main), "class": "lc-line" }));
    if (opt.future && n > 1) {
      plot.appendChild(svgEl("path", { d: smooth(pts.slice(-2)), "class": "lc-line lc-dash" }));
      plot.appendChild(svgEl("circle", { cx: pts[n - 1][0], cy: pts[n - 1][1], r: 4, "class": "lc-fut" }));
    }
    svg.appendChild(plot);

    // Snittlinje
    var ay = y(avg);
    svg.appendChild(svgEl("line", { x1: PL, x2: W - PR, y1: ay, y2: ay, "class": "lc-avg" }));
    function pill(cx, cy, text, cls) {
      var w = text.length * 6.3 + 14;
      cx = Math.max(PL + w / 2, Math.min(W - PR - w / 2, cx));
      var gp = svgEl("g", { "class": "lc-pill " + cls });
      gp.append(svgEl("rect", { x: cx - w / 2, y: cy - 8, width: w, height: 16, rx: 8 }),
        svgEl("text", { x: cx, y: cy + 3.8, "text-anchor": "middle" }, text));
      svg.appendChild(gp);
      return [cx - w / 2, cx + w / 2];
    }
    pill(PL + 30, ay, "snitt " + Math.round(avg), "avg");

    var iMax = core.indexOf(cMax), iMin = core.lastIndexOf(cMin);
    svg.appendChild(svgEl("circle", { cx: pts[iMax][0], cy: pts[iMax][1], r: 4.5, "class": "lc-dot high" }));
    svg.appendChild(svgEl("circle", { cx: pts[iMin][0], cy: pts[iMin][1], r: 4.5, "class": "lc-dot low" }));
    pill(pts[iMax][0], pts[iMax][1] - 15, Math.round(cMax) + " öre", "high");
    pill(pts[iMin][0], Math.min(pts[iMin][1] + 17, H - PB + 4), Math.round(cMin) + " öre", "low");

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
      var last = opt.future && i === n - 1;
      svg.appendChild(svgEl("text", { x: x(i), y: H - 12, "class": "lc-x" + (last ? " fut" : ""), "text-anchor": anchor }, t));
    });

    // Markör och ruta vid tryck/hovring
    var cursor = svgEl("line", { y1: PT - 6, y2: H - PB, "class": "lc-cur" });
    var cdot = svgEl("circle", { r: 5, "class": "lc-cdot" });
    cursor.style.display = cdot.style.display = "none";
    svg.append(cursor, cdot);
    var tip = document.createElement("div");
    tip.className = "lc-tip"; tip.hidden = true;
    el.style.position = "relative";
    el.append(svg, tip);
    function show(clientX) {
      var r = svg.getBoundingClientRect();
      var px = (clientX - r.left) * W / r.width;
      var i = Math.max(0, Math.min(n - 1, Math.round((px - PL) / (W - PL - PR) * (n - 1))));
      cursor.setAttribute("x1", pts[i][0]); cursor.setAttribute("x2", pts[i][0]);
      cdot.setAttribute("cx", pts[i][0]); cdot.setAttribute("cy", pts[i][1]);
      cursor.style.display = cdot.style.display = "";
      tip.innerHTML = "";
      var s = document.createElement("span"); s.textContent = items[i].title + (opt.future && i === n - 1 ? " (imorgon)" : "");
      var b = document.createElement("strong"); b.textContent = ore(items[i].v) + "/kWh";
      tip.append(s, b);
      tip.hidden = false;
      var left = pts[i][0] / W * r.width;
      tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, left - tip.offsetWidth / 2)) + "px";
    }
    function hide() { cursor.style.display = cdot.style.display = "none"; tip.hidden = true; }
    svg.addEventListener("pointermove", function (e) { show(e.clientX); });
    svg.addEventListener("pointerdown", function (e) { show(e.clientX); });
    svg.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") hide(); });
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
    var future = data.end > today();
    var arr = data[area], n = arr.length, days = [];
    for (var i = Math.max(0, n - (future ? 31 : 30)); i < n; i++) if (arr[i] != null) days.push({ k: isoAt(i), v: arr[i] * f });
    days.forEach(function (d) {
      var p = d.k.split("-");
      d.title = Number(p[2]) + " " + MONTHS[Number(p[1]) - 1];
    });
    $("days-title").textContent = "Senaste 30 dagarna – " + area;
    var past = future && days.length > 1 ? days.slice(0, -1) : days;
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
    }, { future: future, key: area });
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
    }, { key: area });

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

  // En länk som gäller ett visst område (?omrade=SE4) går före det sparade valet, men ändrar det inte.
  var linked = (/[?&]omrade=(SE[1-4])\b/.exec(location.search) || [])[1];
  var saved = linked || settings().area;
  if (AREAS.indexOf(saved) >= 0) document.querySelector('input[name="area"][value="' + saved + '"]').checked = true;
  $("hist-form").addEventListener("change", render);
  $("hist-form").addEventListener("submit", function (e) { e.preventDefault(); });

  fetch("data/elpris.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function (d) { data = d; render(); return fillRecent(); })
    .then(render)
    .catch(function () { /* tabellerna i sidan visas ändå */ });
})();
