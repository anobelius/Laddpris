/* Elladda – prisgraf: priset just nu stort överst och en lugn linje genom timsnitten under. Grönt
 * visar bara bästa laddfönstret; dygnets lägsta och högsta har en siffra vid linjen. Drar man fingret
 * eller musen över grafen (eller använder piltangenterna) visas kvartens pris och tid överst.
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
    for (var i = 0; i < steps.length; i++) if (range / steps[i] <= 3) return steps[i];
    return 2000;
  }

  function draw(box, pts, opt) {
    box.textContent = "";
    if (!pts.length) return;
    var id = box._pgId || (box._pgId = "pg" + (++uid));
    var W = Math.max(260, box.clientWidth || 320);
    var H = W < 500 ? 222 : 252;
    var L = 2, R = 34, T = 36, B = 24; // prisskalan står till höger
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
      var tl = el("text", { x: W, y: y(v) + 4, "text-anchor": "end" }, grid);
      tl.textContent = v;
    }
    // Tidsaxel: etikett var 3:e timme (var 6:e om grafen spänner över mer än ett dygn), streck vid midnatt.
    var span = (t1 - t0) / 3.6e6;
    var every = span > 26 ? 6 : 3;
    var axis = el("g", { "class": "pg-axis" }, svg);
    var firstDay = dayFmt.format(pts[0].start);
    pts.forEach(function (p) {
      var s = hm(p.start);
      if (s.slice(3) !== "00") return;
      var h = Number(s.slice(0, 2)), px = x(p.start.getTime());
      if (h === 0 && p.start.getTime() > t0) {
        el("line", { x1: px, x2: px, y1: 6, y2: T + ph, "class": "pg-midnight" }, svg);
        var dl = el("text", { x: px + 4, y: 13, "class": "pg-day" }, svg);
        dl.textContent = dayFmt.format(p.start) === firstDay ? "" : "Imorgon";
      }
      if (h % every === 0 && px - L > 8 && W - R - px > 8) {
        var at = el("text", { x: px, y: H - 6, "text-anchor": "middle" }, axis);
        at.textContent = s.slice(0, 2);
      }
    });

    // Kvarten just nu och de med lägsta och högsta priset.
    var nowI = -1, iMin = 0, iMax = 0;
    pts.forEach(function (p, i) {
      if (opt.now && p.start.getTime() <= opt.now && opt.now < p.end.getTime()) nowI = i;
      if (p.price < pts[iMin].price) iMin = i;
      if (p.price > pts[iMax].price) iMax = i;
    });
    // Mjuk kurva genom timsnitten (alla kvartspriser blir för taggigt). I de timmar där ett pris skrivs ut
    // går den i stället exakt genom den kvarten, så att pricken stämmer med siffran.
    var exact = [nowI].concat(opt.minmax ? [iMin, iMax] : []);
    var hours = [], hk = null;
    pts.forEach(function (p, i) {
      var k = Math.floor(p.start.getTime() / 3.6e6), w = p.end - p.start;
      if (k !== hk) { hours.push({ s: p.start.getTime(), sum: 0, w: 0, at: [] }); hk = k; }
      var h = hours[hours.length - 1];
      h.sum += p.price * 100 * w; h.w += w; h.e = p.end.getTime();
      if (exact.indexOf(i) >= 0) h.at.push([x((p.start.getTime() + p.end.getTime()) / 2), y(p.price * 100)]);
    });
    var cp = [];
    hours.forEach(function (h) { cp.push.apply(cp, h.at.length ? h.at : [[x((h.s + h.e) / 2), y(h.sum / h.w)]]); });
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
    var base = y(Math.max(lo, 0)).toFixed(1);
    var fill = d + "L" + (W - R) + " " + base + "L" + L + " " + base + "Z";
    // Med ett laddfönster är linjen grå och bara fönstret grönt. Utan (elpriset imorgon) är hela linjen grön.
    var bx0 = 0, bx1 = 0;
    if (opt.best) { bx0 = Math.max(L, x(opt.best.start.getTime())); bx1 = Math.min(W - R, x(opt.best.end.getTime())); }
    var hasBest = bx1 > bx0;
    if (hasBest) {
      var band = el("rect", { x: bx0, width: Math.max(3, bx1 - bx0), rx: 4, "class": "pg-best" }, plot);
      el("path", { d: d, "class": "pg-line pg-line-grey" }, plot);
      el("rect", { x: bx0, y: 0, width: Math.max(3, bx1 - bx0), height: H }, el("clipPath", { id: id + "c" }, defs));
    }
    var green = el("g", hasBest ? { "clip-path": "url(#" + id + "c)" } : {}, plot);
    if (!hasBest) el("path", { d: fill, fill: "url(#" + id + "a)", "class": "pg-area" }, green);
    el("path", { d: d, "class": "pg-line" }, green);

    // Det som redan har varit tonas ned; "nu" markeras med linje och punkt.
    if (opt.now && opt.now > t0 && opt.now < t1) {
      // Mitt i kvarten som pågår: där är linjen exakt lika hög som priset i rubriken.
      var nx = nowI >= 0 ? (x(pts[nowI].start.getTime()) + x(pts[nowI].end.getTime())) / 2 : x(opt.now);
      svg.insertBefore(el("rect", { x: L, y: T - 2, width: Math.max(0, nx - L), height: ph + 2, "class": "pg-past" }), plot.nextSibling);
      el("line", { x1: nx, x2: nx, y1: T, y2: T + ph, "class": "pg-nowline" }, svg);
      if (nowI >= 0) {
        var ny = curveY(nx);
        el("circle", { cx: nx, cy: ny, r: 4.5, "class": "pg-dot" }, svg);
      }
    }

    // Lägsta och högsta priset: bara siffran vid linjen, som i en väderprognos.
    var maxT = null;
    if (opt.minmax) {
      if (iMin !== iMax) [[iMin, 17], [iMax, -10]].forEach(function (m) {
        var p = pts[m[0]], mx = (x(p.start.getTime()) + x(p.end.getTime())) / 2, my = curveY(mx);
        el("circle", { cx: mx, cy: my, r: 3, "class": "pg-mm-dot" }, svg);
        var ty = my + m[1], tx = Math.max(L + 10, Math.min(W - R - 10, mx));
        if (m[1] > 0 && ty > T + ph - 3) { // nära botten: ovanför, eller under linjen till vänster om den slutar här
          if (mx > W - R - 16) { tx = mx - 15; ty = Math.min(my + 6, T + ph - 3); } else ty = my - 10;
        }
        if (nowI >= 0 && Math.abs(tx - nx) < 14) tx = mx < nx && nx > L + 30 ? nx - 15 : nx + 15; // inte på nu-strecket
        var mt = el("text", { x: tx, y: ty, "text-anchor": "middle", "class": "pg-mm" }, svg);
        mt.textContent = Math.round(p.price * 100);
        if (m[0] === iMax) maxT = { el: mt, x: tx, y: ty };
      });
    }

    // Bästa laddfönstrets tider, i grönt ovanför linjen
    if (hasBest) {
      var hh = function (d) { var s = hm(d); return s.slice(3) === "00" ? s.slice(0, 2) : s; };
      var bt = "Ladda " + hh(opt.best.start) + "–" + hh(opt.best.end), half = bt.length * 3.4;
      var bm = Math.max(L + half, Math.min(W - R - half, (bx0 + bx1) / 2)), top = T + ph;
      if (nowI >= 0 && Math.abs(bm - nx) < half + 6 && nx + 6 + half * 2 < W - R) bm = nx + 6 + half; // inte på nu-strecket
      for (var q = bm - half; q <= bm + half; q += 4) top = Math.min(top, curveY(Math.max(L, Math.min(W - R, q))));
      var by = Math.max(T - 6, top - 26);
      if (maxT && Math.abs(maxT.x - bm) < half + 14 && Math.abs(maxT.y - by) < 15) {
        by = T - 6; // högsta priset ligger i vägen: texten upp, och siffran bort om den ändå inte får plats
        if (maxT.y - by < 14) maxT.el.remove();
      }
      band.setAttribute("y", by + 6);
      band.setAttribute("height", Math.max(0, T + ph - by - 6));
      el("text", { x: bm, y: by, "text-anchor": "middle", "class": "pg-best-t" }, svg).textContent = bt;
    }

    // Visare som följer fingret/musen
    var guide = el("line", { y1: T, y2: T + ph, "class": "pg-guide", visibility: "hidden" }, svg);
    var mark = el("circle", { r: 5, "class": "pg-mark", visibility: "hidden" }, svg);
    // Rubriken: priset just nu (annars snittet), eller kvarten man pekar på.
    var head = document.createElement("p"), hk1 = document.createElement("span"), hv = document.createElement("strong");
    head.className = "pg-head";
    head.append(hk1, hv);
    function setHead(name, price) { hk1.textContent = name; hv.textContent = ore(price); }
    function headDefault() {
      if (nowI >= 0) return setHead("Just nu", pts[nowI].price);
      var ss = 0, sw = 0;
      pts.forEach(function (p) { var w = p.end - p.start; ss += p.price * w; sw += w; });
      setHead("Snitt", ss / sw);
    }
    headDefault();
    box.appendChild(head);
    box.appendChild(svg);
    var cur = -1;
    function show(i) {
      if (i < 0 || i >= pts.length) return;
      cur = i;
      var p = pts[i], cx = (x(p.start.getTime()) + x(p.end.getTime())) / 2, cy = curveY(cx);
      guide.setAttribute("x1", cx); guide.setAttribute("x2", cx); guide.setAttribute("visibility", "visible");
      mark.setAttribute("cx", cx); mark.setAttribute("cy", cy); mark.setAttribute("visibility", "visible");
      setHead((dayFmt.format(p.start) !== firstDay ? "Imorgon kl. " : "Kl. ") + hm(p.start) + "–" + hm(p.end), p.price);
    }
    function hide() {
      cur = -1; headDefault();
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
    svg.addEventListener("pointerleave", function (e) { hide(); }); // även när fingret släpper
    svg.addEventListener("pointercancel", hide);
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
