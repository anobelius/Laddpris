/* Elladda – prisgraf: mjuk kurva genom timsnitten med tonad yta under, snittlinje,
 * markering för "nu", dagens lägsta/högsta och bästa laddfönster. Exakta
 * kvartspriser visas när man drar över grafen. Dra fingret eller musen över grafen (eller använd
 * piltangenterna) för att se pris och tid.
 *
 * Prisgraf(el, punkter, val)
 *   punkter: [{ start: Date, end: Date, price: SEK/kWh }]
 *   val: { now: ms, best: { start, end }, label: "beskrivning", animate: bool }
 */
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  var TZ = "Europe/Stockholm";
  var hourFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  var dayFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  var uid = 0;

  function hm(d) { return hourFmt.format(d); }
  function ore(p) { return (Math.round(p * 100) + 0).toLocaleString("sv-SE") + " öre"; }
  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function niceStep(range) {
    var steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    for (var i = 0; i < steps.length; i++) if (range / steps[i] <= 4) return steps[i];
    return 2000;
  }

  function draw(box, pts, opt) {
    box.textContent = "";
    if (!pts.length) return;
    var id = box._pgId || (box._pgId = "pg" + (++uid));
    var W = Math.max(260, box.clientWidth || 320);
    var H = W < 500 ? 210 : 240;
    var L = 36, R = 6, T = 20, B = 24;
    var pw = W - L - R, ph = H - T - B;

    var t0 = pts[0].start.getTime(), t1 = pts[pts.length - 1].end.getTime();
    var prices = pts.map(function (p) { return p.price * 100; });
    var max = Math.max.apply(null, prices), min = Math.min.apply(null, prices);
    var step = niceStep(Math.max(max, 0) - Math.min(min, 0) || 1);
    var lo = Math.min(0, Math.floor(min / step) * step);
    var hi = Math.max(step, Math.ceil(max / step) * step);
    function x(t) { return L + (t - t0) / (t1 - t0) * pw; }
    function y(v) { return T + (hi - v) / (hi - lo) * ph; }

    var svg = el("svg", { viewBox: "0 0 " + W + " " + H, width: W, height: H, role: "img", tabindex: "0", "aria-label": opt.label || "Elpris" });
    var defs = el("defs", {}, svg);
    var ga = el("linearGradient", { id: id + "a", x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
    el("stop", { offset: "0", "class": "pg-a0" }, ga);
    el("stop", { offset: "1", "class": "pg-a1" }, ga);

    // Rutnät och prisskala
    var grid = el("g", { "class": "pg-grid" }, svg);
    for (var v = lo; v <= hi + 0.001; v += step) {
      el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), "class": v === 0 ? "pg-zero" : "" }, grid);
      var tl = el("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, grid);
      tl.textContent = v;
    }
    var unit = el("text", { x: 2, y: 11, "class": "pg-unit" }, grid);
    unit.textContent = "öre/kWh";

    // Bästa laddfönster
    if (opt.best) {
      var bx0 = Math.max(L, x(opt.best.start.getTime())), bx1 = Math.min(W - R, x(opt.best.end.getTime()));
      if (bx1 > bx0) {
        el("rect", { x: bx0, y: T, width: Math.max(2, bx1 - bx0), height: ph, rx: 4, "class": "pg-best" }, svg);
        var hh = function (d) { var s = hm(d); return s.slice(3) === "00" ? s.slice(0, 2) : s; };
        var bt = "Bäst " + hh(opt.best.start) + "–" + hh(opt.best.end);
        if (bx1 - bx0 >= bt.length * 5.8 + 6) {
          var btx = el("text", { x: (bx0 + bx1) / 2, y: T + 14, "text-anchor": "middle", "class": "pg-best-t" }, svg);
          btx.textContent = bt;
        }
      }
    }

    // Tidsaxel: etikett var 3:e timme (var 6:e om grafen spänner över mer än ett dygn), streck vid midnatt.
    var span = (t1 - t0) / 3.6e6;
    var every = span > 26 ? 6 : 3;
    var axis = el("g", { "class": "pg-axis" }, svg);
    var firstDay = dayFmt.format(pts[0].start), dayLabel = null;
    pts.forEach(function (p) {
      var s = hm(p.start);
      if (s.slice(3) !== "00") return;
      var h = Number(s.slice(0, 2)), px = x(p.start.getTime());
      if (h === 0 && p.start.getTime() > t0) {
        el("line", { x1: px, x2: px, y1: T - 6, y2: T + ph, "class": "pg-midnight" }, svg);
        var dl = el("text", { x: px + 4, y: T - 8, "class": "pg-day" }, svg);
        dl.textContent = dayFmt.format(p.start) === firstDay ? "" : "Imorgon";
        if (dl.textContent) dayLabel = { el: dl, x: px + 4, w: dl.textContent.length * 6.6 };
      }
      if (h % every === 0 && px - L > 6 && W - R - px > 8) {
        var at = el("text", { x: px, y: H - 6, "text-anchor": "middle" }, axis);
        at.textContent = s.slice(0, 2);
      }
    });

    // Mjuk kurva genom timsnitten (kvartspriser slås ihop per timme).
    var hours = [], hk = null;
    pts.forEach(function (p) {
      var k = Math.floor(p.start.getTime() / 3.6e6), w = p.end - p.start;
      if (k !== hk) { hours.push({ s: p.start.getTime(), e: p.end.getTime(), sum: 0, w: 0 }); hk = k; }
      var h = hours[hours.length - 1];
      h.sum += p.price * 100 * w; h.w += w; h.e = p.end.getTime();
    });
    var cp = hours.map(function (h) { return [x((h.s + h.e) / 2), y(h.sum / h.w)]; });
    cp.unshift([x(t0), cp[0][1]]);
    cp.push([x(t1), cp[cp.length - 1][1]]);
    var d = "M" + cp[0][0].toFixed(1) + " " + cp[0][1].toFixed(1);
    for (var ci = 1; ci < cp.length; ci++) {
      var c0 = cp[ci - 1], c1 = cp[ci], cm = ((c0[0] + c1[0]) / 2).toFixed(1);
      d += "C" + cm + " " + c0[1].toFixed(1) + " " + cm + " " + c1[1].toFixed(1) + " " + c1[0].toFixed(1) + " " + c1[1].toFixed(1);
    }
    // Kurvans höjd vid en viss x-position (för punkter som ska ligga på linjen).
    function curveY(px) {
      for (var i = 1; i < cp.length; i++) {
        if (px > cp[i][0] && i < cp.length - 1) continue;
        var a = cp[i - 1], b = cp[i], m = (a[0] + b[0]) / 2, lo2 = 0, hi2 = 1, tt = .5;
        for (var k = 0; k < 24; k++) {
          tt = (lo2 + hi2) / 2;
          var u = 1 - tt, xx = u * u * u * a[0] + 3 * u * u * tt * m + 3 * u * tt * tt * m + tt * tt * tt * b[0];
          if (xx < px) lo2 = tt; else hi2 = tt;
        }
        var v = 1 - tt;
        return v * v * v * a[1] + 3 * v * v * tt * a[1] + 3 * v * tt * tt * b[1] + tt * tt * tt * b[1];
      }
      return cp[cp.length - 1][1];
    }
    var plot = el("g", { "class": "pg-plot" + (opt.animate ? " pg-anim" : "") }, svg);
    el("path", { d: d + "L" + (W - R) + " " + y(Math.max(lo, 0)).toFixed(1) + "L" + L + " " + y(Math.max(lo, 0)).toFixed(1) + "Z", fill: "url(#" + id + "a)", "class": "pg-area" }, plot);
    el("path", { d: d, "class": "pg-line" }, plot);

    function pill(cx, cy, text, cls, align) {
      var w = text.length * 6.2 + 14;
      var left = align === "end" ? cx - w : align === "start" ? cx : cx - w / 2;
      left = Math.max(L, Math.min(W - R - w, left));
      var g = el("g", { "class": "pg-pill " + cls }, svg);
      el("rect", { x: left, y: cy - 8, width: w, height: 16, rx: 8 }, g);
      var tx = el("text", { x: left + w / 2, y: cy + 3.8, "text-anchor": "middle" }, g);
      tx.textContent = text;
      return g;
    }

    // Snittlinje för första dygnet
    var dayEnd = t1;
    pts.some(function (p) { if (dayFmt.format(p.start) !== firstDay) { dayEnd = p.start.getTime(); return true; } return false; });
    var sw = 0, ss = 0;
    pts.forEach(function (p) { if (p.start.getTime() < dayEnd) { var w = p.end - p.start; ss += p.price * 100 * w; sw += w; } });
    if (sw) {
      var ay = y(ss / sw);
      el("line", { x1: L, x2: x(dayEnd), y1: ay, y2: ay, "class": "pg-avg" }, svg);
      // Tidigt på dygnet ligger nu-punkten till vänster: då står etiketten till höger.
      var tidigt = opt.now != null && x(opt.now) > L - 10 && x(opt.now) < L + 80;
      pill(tidigt ? x(dayEnd) - 2 : L + 2, ay, "snitt " + Math.round(ss / sw), "pg-pill-avg", tidigt ? "end" : "start");
    }

    // Det som redan har varit tonas ned; "nu" markeras med linje och punkt.
    var nowI = -1;
    if (opt.now && opt.now > t0 && opt.now < t1) {
      var nx = x(opt.now);
      svg.insertBefore(el("rect", { x: L, y: T - 2, width: Math.max(0, nx - L), height: ph + 2, "class": "pg-past" }), plot.nextSibling);
      el("line", { x1: nx, x2: nx, y1: T, y2: T + ph, "class": "pg-nowline" }, svg);
      pts.some(function (p, i) { if (p.start.getTime() <= opt.now && opt.now < p.end.getTime()) { nowI = i; return true; } return false; });
      if (nowI >= 0) {
        var ny = curveY(nx);
        var nowPill = pill(nx > L + 100 ? nx - 6 : nx + 6, 9, "Nu " + Math.round(pts[nowI].price * 100) + " öre", "pg-pill-now", nx > L + 100 ? "end" : "start");
        // "Imorgon" vid midnattsstrecket får inte hamna under etiketten: flytta den till höger om etiketten,
        // och göm den om den då inte ryms (strecket visar ändå var dygnet byts).
        if (dayLabel) {
          var nowBox = nowPill.firstChild, nowL = +nowBox.getAttribute("x"), nowW = +nowBox.getAttribute("width");
          if (dayLabel.x < nowL + nowW + 2 && dayLabel.x + dayLabel.w > nowL - 2) {
            var nlx = nowL + nowW + 6;
            if (nlx + dayLabel.w <= W - R) dayLabel.el.setAttribute("x", nlx);
            else dayLabel.el.style.display = "none";
          }
        }
        // Pulsen är ett HTML-element ovanpå grafen (transform/opacity sköts av grafikkretsen),
        // en animerad SVG-cirkel tvingar fram omräkning av hela sidans layout i varje bildruta.
        var pulseAt = [nx / W * 100, ny / H * 100];
        el("circle", { cx: nx, cy: ny, r: 4.5, "class": "pg-dot" }, svg);
      }
    }

    // Dagens lägsta och högsta pris: liten prick med etikett (lägst under, högst över linjen).
    if (opt.minmax) {
      var di = [];
      pts.forEach(function (p, i) { if (dayFmt.format(p.start) === firstDay) di.push(i); });
      if (di.length > 1) {
        var iMin = di[0], iMax = di[0];
        di.forEach(function (i) { if (pts[i].price < pts[iMin].price) iMin = i; if (pts[i].price > pts[iMax].price) iMax = i; });
        [[iMin, "low", "Lägst"], [iMax, "high", "Högst"]].forEach(function (m) {
          var p = pts[m[0]], mx = (x(p.start.getTime()) + x(p.end.getTime())) / 2, my = curveY(mx);
          var g = el("g", { "class": "pg-mm pg-mm-" + m[1] }, svg);
          el("circle", { cx: mx, cy: my, r: 4.5, "class": "pg-mm-dot" }, g);
          var above = m[1] === "high";
          pill(mx, above ? Math.max(T - 2, my - 15) : Math.min(T + ph - 8, my + 17), m[2] + " " + Math.round(p.price * 100), "pg-pill-" + m[1]);
        });
      }
    }

    // Visare som följer fingret/musen
    var guide = el("line", { y1: T, y2: T + ph, "class": "pg-guide", visibility: "hidden" }, svg);
    var mark = el("circle", { r: 5, "class": "pg-mark", visibility: "hidden" }, svg);
    box.appendChild(svg);
    if (typeof pulseAt !== "undefined" && pulseAt) {
      var pulse = document.createElement("span");
      pulse.className = "pg-pulse";
      pulse.style.left = pulseAt[0] + "%";
      pulse.style.top = pulseAt[1] + "%";
      box.insertBefore(pulse, svg);
    }
    var tip = document.createElement("div");
    tip.className = "pg-tip";
    tip.hidden = true;
    box.appendChild(tip);

    var cur = -1;
    function show(i) {
      if (i < 0 || i >= pts.length) return;
      cur = i;
      var p = pts[i], cx = (x(p.start.getTime()) + x(p.end.getTime())) / 2, cy = curveY(cx);
      guide.setAttribute("x1", cx); guide.setAttribute("x2", cx); guide.setAttribute("visibility", "visible");
      mark.setAttribute("cx", cx); mark.setAttribute("cy", cy); mark.setAttribute("visibility", "visible");
      tip.textContent = "";
      var b = document.createElement("strong");
      b.textContent = ore(p.price);
      tip.append(b, document.createTextNode(" kl. " + hm(p.start) + "–" + hm(p.end)));
      tip.hidden = false;
      var tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(W - tw, cx - tw / 2)) + "px";
      tip.style.top = Math.max(0, cy - 44) + "px";
    }
    function hide() {
      cur = -1; tip.hidden = true;
      guide.setAttribute("visibility", "hidden"); mark.setAttribute("visibility", "hidden");
    }
    function at(clientX) {
      var r = svg.getBoundingClientRect();
      var t = t0 + ((clientX - r.left) * (W / r.width) - L) / pw * (t1 - t0);
      for (var i = 0; i < pts.length; i++) if (t < pts[i].end.getTime()) return i;
      return pts.length - 1;
    }
    svg.addEventListener("pointermove", function (e) { show(at(e.clientX)); });
    svg.addEventListener("pointerdown", function (e) { show(at(e.clientX)); });
    svg.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") hide(); });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        var start = cur >= 0 ? cur : (nowI >= 0 ? nowI : 0);
        show(cur < 0 ? start : start + (e.key === "ArrowRight" ? 1 : -1));
      } else if (e.key === "Escape") hide();
    });
  }

  window.Prisgraf = function (box, pts, opt) {
    box._pg = [pts, opt || {}];
    draw(box, pts, opt || {});
    box._pg[1] = Object.assign({}, opt, { animate: false });
    if (!box._pgRO && window.ResizeObserver) {
      var w = box.clientWidth;
      box._pgRO = new ResizeObserver(function () {
        if (Math.abs(box.clientWidth - w) < 2) return;
        w = box.clientWidth;
        draw(box, box._pg[0], box._pg[1]);
      });
      box._pgRO.observe(box);
    }
  };
})();
