/* Elladda – siffror som ändras rullar mjukt till det nya värdet. Priser (kr/öre) blinkar
 * kort orangeröda med ↑ när de blir dyrare och gröna med ↓ när de blir billigare.
 * Fungerar på alla sidor: bevakar resultatrutorna med MutationObserver, så att räknarnas
 * egen kod bara skriver ut slutvärdet. Inget animeras när sidan laddas eller vid "reducera rörelse". */
(function () {
  "use strict";
  if (!window.MutationObserver || !window.requestAnimationFrame) return;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) return;

  var SELECTORS = [
    ".area-now", "#cost-now", "#cost-best", "#today-min", "#today-avg", "#today-max", "#summary",
    "#compare-rows", "#compare-summary", "#permil-rows", "#permil-summary",
    "#vi-rows", "#vi-summary", "#eb-rows", "#eb-summary", "#brf-rows", "#sn-rows", "#lb-rows", "#ef-rows",
    "#s-min", "#s-avg", "#s-max", "#hour-rows", "#d-min", "#d-avg", "#d-max"
  ];
  var DUR = 900, FLASH = 1700;
  var NUM = /\u2212?\d{1,3}(?:[\u00a0\u202f ]\d{3})+(?:,\d+)?|\u2212?\d+(?:,\d+)?/g; // \u2212 = minustecknet (−5 öre)

  function parse(t) {
    var nums = [], m;
    NUM.lastIndex = 0;
    while ((m = NUM.exec(t))) nums.push(m[0]);
    return { tpl: t.replace(NUM, "#"), nums: nums };
  }
  function val(s) { return parseFloat(s.replace(/[\u00a0\u202f ]/g, "").replace("\u2212", "-").replace(",", ".")); }
  function format(v, like) {
    var dec = (like.split(",")[1] || "").length;
    var sepM = /[\u00a0\u202f ]/.exec(like);
    var parts = Math.abs(v).toFixed(dec).split(".");
    if (sepM) parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, sepM[0]);
    return (v < 0 && /[1-9]/.test(parts.join("")) ? "\u2212" : "") + parts[0] + (dec ? "," + parts[1] : "");
  }
  function texts(root) {
    var out = [], w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }

  // Byter man elavtal, moms eller bil betyder siffrorna något annat: då visas alla nya belopp direkt, så att ingen läser en mellansumma.
  var direkt = -1e9;
  ["input", "change"].forEach(function (typ) {
    document.addEventListener(typ, function (e) { if (e.target.name === "contract" || e.target.id === "vat" || /(^|-)car$/.test(e.target.id)) direkt = performance.now(); }, true);
  });

  var tweens = [], running = false, obs;
  function loop(t) {
    tweens = tweens.filter(function (tw) {
      if (!tw.node.isConnected || tw.node.nodeValue !== tw.last) return false;
      if (tw.t0 === null) tw.t0 = t;
      var k = Math.min(1, (t - tw.t0) / DUR), e = 1 - Math.pow(1 - k, 3), i = 0;
      var s = k >= 1 ? tw.to : tw.tpl.replace(/#/g, function () {
        var a = tw.a[i], b = tw.b[i++];
        return format(a.v + (b.v - a.v) * e, b.s);
      });
      tw.node.nodeValue = s;
      tw.last = s;
      placeArrow(tw.node.parentElement, true); // pilen följer siffrans slut under rullningen
      return k < 1;
    });
    obs.takeRecords(); // våra egna skrivningar ska inte räknas som nya ändringar
    if (tweens.length) requestAnimationFrame(loop); else running = false;
  }

  function flash(el, up) {
    if (!el || el.textContent.length > 30 || !/kr|öre/.test(el.textContent)) return;
    el.classList.remove("num-up", "num-down", "num-noarrow");
    void el.offsetWidth; // starta om animationen
    if (!el.classList.contains("area-now")) placeArrow(el);
    el.classList.add(up ? "num-up" : "num-down");
    clearTimeout(el._numT);
    el._numT = setTimeout(function () { el.classList.remove("num-up", "num-down", "num-noarrow"); }, FLASH);
  }

  // Pilen placeras direkt efter texten (eller före den om det inte finns plats), aldrig
  // utanför rutan. Mitt i en mening finns ingen plats utan att krocka: där blinkar bara färgen.
  function placeArrow(el, widen) {
    if (!el || el.classList.contains("area-now") || el.classList.contains("num-noarrow")) return;
    if (!el.classList.contains("num-up") && !el.classList.contains("num-down") && widen) return;
    if (getComputedStyle(el).display === "inline") { el.classList.add("num-noarrow"); return; }
    var r = document.createRange();
    r.selectNodeContents(el);
    var tb = r.getBoundingClientRect(), eb = el.getBoundingClientRect();
    var w = parseFloat(getComputedStyle(el).fontSize) * 0.6 + 4;
    var x = null;
    if (eb.right - tb.right >= w) x = tb.right - eb.left + 5;
    else if (tb.left - eb.left >= w) x = tb.left - eb.left - w;
    if (widen) {
      var prev = parseFloat(el.style.getPropertyValue("--num-x"));
      if (x === null || isNaN(prev)) return;
      if (eb.width - x >= w) el.style.setProperty("--num-x", Math.round(x) + "px"); // följ textens slut
      return;
    }
    if (x === null) el.classList.add("num-noarrow");
    else el.style.setProperty("--num-x", Math.round(x) + "px");
  }

  function changed(root) {
    var nodes = texts(root), now = nodes.map(function (n) { return n.nodeValue; });
    var before = root._numTexts || [];
    root._numTexts = now;
    if (performance.now() - direkt < 400) return;
    // Har en text bytts betyder siffrorna något annat än nyss: då visas de nya direkt.
    var mall = function (l) { return l.map(function (t) { return t.replace(NUM, "#"); }).join("|"); };
    if (mall(before) !== mall(now)) return;
    nodes.forEach(function (node, i) {
      var oldT = before[i], newT = now[i];
      if (oldT == null || oldT === newT || /\d:\d/.test(newT)) return;
      var a = parse(oldT), b = parse(newT);
      if (!b.nums.length || a.tpl !== b.tpl || a.nums.length !== b.nums.length) return;
      var av = a.nums.map(function (s) { return { s: s, v: val(s) }; });
      var bv = b.nums.map(function (s) { return { s: s, v: val(s) }; });
      var first = -1;
      for (var k = 0; k < av.length; k++) if (av[k].v !== bv[k].v) { first = k; break; }
      if (first < 0) return;
      tweens = tweens.filter(function (tw) { return tw.node !== node; });
      var start = b.tpl.replace(/#/g, (function () { var j = 0; return function () { return av[j++].s; }; })());
      // Pilen placeras efter slutvärdet och följer sedan siffran medan den rullar.
      flash(node.parentElement, bv[first].v > av[first].v);
      node.nodeValue = start;
      placeArrow(node.parentElement, true);
      tweens.push({ node: node, tpl: b.tpl, a: av, b: bv, to: newT, last: start, t0: null });
    });
    // En siffra som byter text utan att rulla (t.ex. "98,65 kr" -> "111 kr") och som fortfarande
    // blinkar: flytta pilen till rätt plats efter den nya texten.
    var lit = [].slice.call(root.querySelectorAll(".num-up, .num-down"));
    if (root.classList.contains("num-up") || root.classList.contains("num-down")) lit.push(root);
    lit.forEach(function (el) {
      if (tweens.some(function (tw) { return el.contains(tw.node); })) return;
      el.classList.remove("num-noarrow");
      el.style.removeProperty("--num-x");
      placeArrow(el);
    });
    if (tweens.length && !running) { running = true; requestAnimationFrame(loop); }
    obs.takeRecords();
  }

  obs = new MutationObserver(function (records) {
    var roots = [];
    records.forEach(function (r) {
      var el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      while (el && !el._numRoot) el = el.parentElement;
      if (el && roots.indexOf(el) < 0) roots.push(el);
    });
    roots.forEach(changed);
  });

  function watch() {
    document.querySelectorAll(SELECTORS.join(",")).forEach(function (root) {
      if (root._numRoot) return;
      root._numRoot = true;
      root._numTexts = texts(root).map(function (n) { return n.nodeValue; });
      obs.observe(root, { subtree: true, childList: true, characterData: true });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch); else watch();
})();
