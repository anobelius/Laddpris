/* Elladda – räknar ut vad det kostar att ladda elbilen och när det är billigast.
 * Elpriser: https://www.elprisetjustnu.se (öppet API, priser i SEK/kWh exkl. moms).
 * Hanterar både timpriser (24 per dygn) och kvartspriser (96 per dygn). */
(function () {
  "use strict";

  // Gamla länkar till /index.html: visa bara / i adressfältet.
  if (/\.html$/.test(location.pathname) && history.replaceState) {
    history.replaceState(null, "", location.pathname.replace(/index\.html$/, "").replace(/\.html$/, "") + location.search + location.hash);
  }

  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var LOSS_FACTOR = 0.9; // ca 10 % laddförluster
  var DEFAULT_KWH_PER_MIL = 1.8; // för "Annan bil"
  var FEES_GUESS = 80; // öre/kWh för nätavgift, skatt och påslag när fältet är tomt
  // Hushåll i hela Norrbotten och Västerbotten, och därmed i hela SE1, betalar 9,6 öre (12 öre med moms) mindre i energiskatt.
  var NORRSKATT = 12;
  function stdAvgift(area) { return FEES_GUESS - (area === "SE1" ? NORRSKATT : 0); }
  function arStdAvgift(v) { return Number(v) === FEES_GUESS || Number(v) === FEES_GUESS - NORRSKATT; }
  function winterOf(s) { return s.winter ? window.voltladdLevel(s.winterLevel) : null; } // från cars.js, samma påslag som guidernas räknare
  // Andel av elen från nätet som hamnar i batteriet.
  function lossFactor(s) { var w = winterOf(s); return s.losses ? (w ? w.loss : LOSS_FACTOR) : 1; }
  // Förbrukningen i vinterläget i förhållande till årssnittet, beroende på om bilen har värmepump.
  function useFactor(s) { return window.voltladdUse(winterOf(s), findCar(s.car)); }
  function extrasText(s, and) {
    var parts = [];
    if (s.losses) parts.push("laddförluster");
    if (s.winter) parts.push(winterOf(s).text);
    return parts.length ? (and ? " och " : " inkl. ") + parts.join(" och ") : "";
  }

  var CARS = window.VOLTLADD_CARS; // från cars.js

  function findCar(id) {
    for (var i = 0; i < CARS.length; i++) if (CARS[i].id === id) return CARS[i];
    return null;
  }

  var $ = function (id) { return document.getElementById(id); };
  var form = $("settings");
  var cache = {}; // url -> Promise<slots|null>
  var currentArea = null;
  var currentSlots = null;
  var loadedForDate = null;

  // ---------- Datum & formattering ----------

  function stockholmDate(d) {
    // "2026-12-16" i svensk tid
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit"
    }).format(d);
  }

  function stockholmHour(d) {
    return Number(new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));
  }

  function addDays(isoDate, n) {
    var p = isoDate.split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.toISOString().slice(0, 10);
  }

  function hm(d) {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: TZ, hour: "2-digit", minute: "2-digit"
    }).format(d);
  }

  function hourOf(d) {
    return Number(new Intl.DateTimeFormat("sv-SE", {
      timeZone: TZ, hour: "2-digit", hourCycle: "h23"
    }).format(d));
  }

  function dayWord(d, today) {
    var date = stockholmDate(d);
    var h = hourOf(d);
    if (date === today) {
      if (h >= 18) return "i kväll";
      if (h < 7 && hourOf(new Date()) < 7) return "i natt";
      return "idag";
    }
    if (date === addDays(today, 1)) return h < 7 ? "i natt" : "imorgon";
    return date;
  }

  // Sluttid för en laddning: "kl. 05:23", eller "i natt kl. 02:18" när den slutar ett annat dygn än den startar.
  // Sluttiden är starttiden plus laddtiden i hela minuter, så att den stämmer med duration().
  function shownEnd(end, start) {
    return new Date(Math.floor(start.getTime() / 6e4) * 6e4 + wholeMinutes((end - start) / 3.6e6) * 6e4);
  }
  function endAt(end, start, today) {
    end = shownEnd(end, start);
    // Klart exakt vid midnatt hör till samma dygn: "klar kl. 00:00", utan dag eller datum.
    return (stockholmDate(new Date(end.getTime() - 1)) !== stockholmDate(start) ? dayWord(end, today) + " " : "") + "kl. " + hm(end);
  }
  // "22:45–05:12", och "15:00–imorgon 12:42" när passet är så långt att dagen annars kan missförstås.
  function passText(r, today) {
    var end = shownEnd(r.end, r.start);
    return hm(r.start) + "–" + (end - r.start >= 432e5 && stockholmDate(new Date(end - 1)) !== stockholmDate(r.start) ? dayWord(end, today) + " " : "") + hm(end);
  }
  // Ett bestämt klockslag, som när en billig tid tar slut. Starten räknas från hel minut, annars kan 07:30 visas som 07:29.
  function clockAt(d, start, today) { return endAt(d, new Date(Math.floor(start.getTime() / 6e4) * 6e4), today); }

  function kr(v) {
    if (Math.abs(v) < 0.005) v = 0; // annars skrivs små minusbelopp ut som "−0,00 kr"
    var abs = Math.abs(v);
    return v.toLocaleString("sv-SE", {
      style: "currency", currency: "SEK",
      minimumFractionDigits: abs < 100 ? 2 : 0,
      maximumFractionDigits: abs < 100 ? 2 : 0
    });
  }

  function krHel(v) {
    return (Math.round(v) + 0).toLocaleString("sv-SE") + "\u00a0kr";
  }

  function ore(sekPerKwh) {
    return (Math.round(sekPerKwh * 100) + 0).toLocaleString("sv-SE") + "\u00a0öre";
  }

  function wholeMinutes(hours) { return hours > 0 ? Math.max(1, Math.round(hours * 60 + 1e-4)) : 0; }
  function duration(hours) {
    var mins = wholeMinutes(hours);
    var h = Math.floor(mins / 60), m = mins % 60;
    if (h === 0) return m + " min";
    if (m === 0) return h + " h";
    return h + " h " + m + " min";
  }

  function num(v, d) {
    return v.toLocaleString("sv-SE", { maximumFractionDigits: d == null ? 1 : d });
  }

  // ---------- Hämtning av priser ----------

  function fetchDay(area, isoDate) {
    var url = API + isoDate.slice(0, 4) + "/" + isoDate.slice(5) + "_" + area + ".json";
    if (!cache[url]) {
      cache[url] = fetch(url, { cache: "no-cache" })
        .then(function (res) {
          if (res.status === 404) return null; // t.ex. morgondagen ej publicerad
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(function (rows) {
          if (!rows) return null;
          var out = rows.map(function (r) {
            return {
              key: r.time_start,
              start: new Date(r.time_start),
              end: new Date(r.time_end),
              spot: Number(r.SEK_per_kWh)
            };
          });
          out.fetched = Date.now();
          return out;
        })
        .catch(function (err) {
          delete cache[url]; // försök igen nästa gång
          throw err;
        });
    }
    return cache[url];
  }

  function loadPrices(area) {
    var today = stockholmDate(new Date());
    return Promise.all([
      fetchDay(area, today),
      // Morgondagens priser publiceras runt kl. 13, så fråga inte innan dess.
      stockholmHour(new Date()) >= 12
        ? fetchDay(area, addDays(today, 1)).catch(function () { return null; })
        : Promise.resolve(null)
    ]).then(function (days) {
      if (!days[0]) throw new Error("Inga priser för idag");
      var slots = days[0].concat(days[1] || []);
      slots.sort(function (a, b) { return a.start - b.start; });
      return { slots: slots, hasTomorrow: !!days[1], today: today, fetched: Math.max(days[0].fetched, days[1] ? days[1].fetched : 0) };
    });
  }

  // ---------- Inställningar ----------

  function populateCars() {
    var sel = $("car");
    var groups = {};
    CARS.forEach(function (c) {
      if (!groups[c.brand]) {
        groups[c.brand] = document.createElement("optgroup");
        groups[c.brand].label = c.brand;
        sel.appendChild(groups[c.brand]);
      }
      var o = document.createElement("option");
      o.value = c.id;
      o.textContent = window.voltladdName(c) + " – " + num(c.kwh, 1) + " kWh";
      groups[c.brand].appendChild(o);
    });
    // Förstagångsbesök: ingen bil vald förrän besökaren väljer sin egen.
    var ph = document.createElement("option");
    ph.value = "";
    ph.textContent = "Välj din bil";
    ph.disabled = true;
    sel.insertBefore(ph, sel.firstChild);
    sel.value = "";
    var o = document.createElement("option");
    o.value = "custom";
    o.textContent = "Annan bil – ange batteristorlek";
    sel.appendChild(o);
  }

  // ---------- Sök bil med förslag medan man skriver ----------
  // "me" ger Mercedes-Benz (och Mégane), "id4"/"ID.4"/"id 4" ger ID.4.
  // Vanliga bilar (popular i cars.js) kommer först.

  // Årtal i modellnamnet: "(2021–2025)", "(2026)" eller "(från 2025)". null om året inte framgår.
  // Bilar som fortfarande säljs räknas till och med i år: vad som går att köpa senare vet ingen.
  var NOW_YEAR = new Date().getFullYear();
  function years(c) {
    if (c.fran) return [c.fran, c.till || Math.max(NOW_YEAR, c.fran)]; // väntade bilar hittas på sitt startår
    var m = /\((från )?(20\d\d)(?:\u2013(20\d\d))?\)$/.exec(c.model);
    return m && [+m[2], m[1] ? NOW_YEAR : +(m[3] || m[2])];
  }
  // Det som inte står i rubriken: "från 2026", "2021–2024" eller "från 2025 · 95 hk".
  function extraText(c) { return [window.voltladdExtra(c), yearText(c)].filter(Boolean).join(" · "); }
  // "från 2026" eller "2019–2024" för bilar utan årtal i namnet.
  function yearText(c) {
    return !c.fran ? "" : c.fran > NOW_YEAR ? "väntas " + c.fran : !c.till ? window.voltladdOppet("från " + c.fran) : c.till === c.fran ? String(c.fran) : c.fran + "\u2013" + c.till;
  }

  // Samma sökning som på resten av sajten (bilsok.js).
  function suggest(q) { return window.voltladdForslag(q); }

  // Ger hela sökningen ingen träff visas de närmaste: samma sökning utan sista ordet, tills något hittas.
  function narmast(q) {
    var w = q.split(/\s+/), hits = [];
    while (w.length > 1 && !hits.length) { w.pop(); hits = suggest(w.join(" ")); }
    return { q: w.join(" "), hits: hits };
  }

  var sugList = [], sugNara = null;
  var sugActive = -1;

  function closeSuggest() {
    $("car-suggest").hidden = true;
    $("car-search").setAttribute("aria-expanded", "false");
    $("car-search").removeAttribute("aria-activedescendant");
    sugActive = -1;
  }

  function setActive(i) {
    var items = $("car-suggest").querySelectorAll('[role="option"]');
    if (!items.length) return;
    sugActive = (i + items.length) % items.length;
    for (var k = 0; k < items.length; k++) items[k].setAttribute("aria-selected", k === sugActive ? "true" : "false");
    $("car-search").setAttribute("aria-activedescendant", items[sugActive].id);
    items[sugActive].scrollIntoView({ block: "nearest" });
  }

  // Sökrutan visar vald bil. Står namnet kvar oförändrat räknas det som tom sökning.
  function carLabel(id) {
    if (id === "custom") return "Annan bil";
    var c = findCar(id);
    return c ? window.voltladdName(c) : "";
  }
  function showChosen() {
    var input = $("car-search");
    if (input) input.value = carLabel($("car").value);
  }

  function openSuggest() {
    var input = $("car-search");
    var q = input.value.trim();
    if (q && q === carLabel($("car").value)) q = "";
    var ul = $("car-suggest");
    var status = $("car-search-status");
    sugList = suggest(q);
    sugNara = q && !sugList.length ? narmast(q) : null;
    if (sugNara && sugNara.hits.length) sugList = sugNara.hits; else sugNara = null;
    ul.textContent = "";
    sugActive = -1;
    input.removeAttribute("aria-activedescendant");
    if (!q || sugNara) {
      var head = document.createElement("li");
      head.className = "car-suggest-head";
      head.setAttribute("role", "presentation");
      head.textContent = sugNara ? "Ingen exakt träff. Visar " + sugNara.q : "Vanliga elbilar";
      ul.appendChild(head);
    }
    sugList.forEach(function (c, i) {
      var li = document.createElement("li");
      li.id = "car-sug-" + i;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");
      li.setAttribute("data-id", c.id);
      var name = document.createElement("span");
      name.className = "sug-name";
      name.textContent = window.voltladdOppet(window.voltladdName(c));
      if (c.drift) name.append(Object.assign(document.createElement("small"), { textContent: c.drift }));
      if (c.se) name.append(Object.assign(document.createElement("small"), { textContent: window.voltladdSe(c) }));
      li.appendChild(name);
      var kwh = document.createElement("span");
      kwh.className = "sug-kwh";
      kwh.textContent = num(c.kwh, 1) + " kWh" + (yearText(c) ? " · " + yearText(c) : "");
      li.appendChild(kwh);
      ul.appendChild(li);
    });
    if (q && !sugList.length) {
      var none = document.createElement("li");
      none.className = "car-suggest-none";
      none.setAttribute("role", "presentation");
      none.textContent = "Ingen bil hittades. Välj ”Annan bil” nedan och ange batteristorleken.";
      ul.appendChild(none);
    }
    // Sista valet: egen bil med egen batteristorlek.
    var other = document.createElement("li");
    other.id = "car-sug-" + sugList.length;
    other.className = "sug-other";
    other.setAttribute("role", "option");
    other.setAttribute("aria-selected", "false");
    other.setAttribute("data-id", "custom");
    other.textContent = "Annan bil – ange batteristorlek";
    ul.appendChild(other);
    sugList = sugList.concat([{ id: "custom" }]);
    ul.hidden = false;
    input.setAttribute("aria-expanded", "true");
    status.textContent = !q ? "" : sugNara ? "Ingen exakt träff. " + sugList.length + " förslag för " + sugNara.q + "." : sugList.length ? sugList.length + " förslag. Använd pil upp och ner." : "Ingen bil hittades.";
  }

  function pickCar(id) {
    var sel = $("car");
    var input = $("car-search");
    sel.value = id;
    setYear((input.value.match(/\b20(1\d|2\d)\b/g) || []).slice(-1)[0]);
    input.value = carLabel(id);
    closeSuggest();
    $("car-search-status").textContent = "";
    var vs = $("car-chosen-sr");
    if (vs) vs.textContent = "Vald bil: " + carLabel(id) + ".";
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    // Inställningarna förblir öppna så att man hinner gå igenom resten av valen;
    // de fälls ihop med "Spara och stäng" eller "Fäll ihop".
  }

  function initCarSearch() {
    var input = $("car-search");
    var ul = $("car-suggest");
    if (!input || !ul) return;
    // Krysset tar bort den valda bilen, så att man kan välja bort den helt.
    var clear = $("car-clear");
    if (clear) clear.addEventListener("click", function () {
      var sel = $("car");
      sel.value = "";
      input.value = "";
      closeSuggest();
      var vs = $("car-chosen-sr");
      if (vs) vs.textContent = "Ingen bil vald.";
      $("car-search-status").textContent = "Bilen är borttagen.";
      sel.dispatchEvent(new Event("input", { bubbles: true }));
    });
    input.addEventListener("focus", function () { openSuggest(); try { input.select(); } catch (e) { /* ok */ } });
    input.addEventListener("click", function () { if (ul.hidden) openSuggest(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (ul.hidden) openSuggest();
        setActive(sugActive + (e.key === "ArrowDown" ? 1 : -1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        var typed = input.value.trim() && input.value.trim() !== carLabel($("car").value);
        var i = sugActive >= 0 ? sugActive : typed && !sugNara && sugList.length > 1 ? 0 : -1;
        if (!ul.hidden && sugList[i]) pickCar(sugList[i].id);
      } else if (e.key === "Escape") {
        if (!ul.hidden) { e.preventDefault(); closeSuggest(); }
      } else if (e.key === "Tab") {
        closeSuggest();
      }
    });
    // mousedown i listan ska inte ta fokus från sökrutan innan klicket valt bilen.
    ul.addEventListener("mousedown", function (e) { e.preventDefault(); });
    ul.addEventListener("click", function (e) {
      var li = e.target.closest('[role="option"]');
      if (li) pickCar(li.getAttribute("data-id"));
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        closeSuggest();
        // Ingen bil vald ur listan: visa den bil som gäller igen.
        if (document.activeElement !== input) { showChosen(); $("car-search-status").textContent = ""; }
      }, 120);
    });
  }

  // Bilsidorna: svep bilen i sidled (eller använd pilarna och piltangenterna) för att gå till nästa bils sida.
  // Grannarna står som vanliga länkar i sidan (swipeNav i scripts/bygg.js), så pilarna fungerar även utan skript.
  // Nästa sidas innehåll läggs in på plats (bytBil) i stället för att hela sidan laddas om: då hoppar varken
  // skrollen, texten eller priset. bilNr räknas upp vid varje byte, så att den gamla bilens lyssnare slutar.
  var bilNr = 0, bilSidor = {};
  function bilSida(url) {
    if (!bilSidor[url]) {
      bilSidor[url] = fetch(url).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      }).then(function (t) { return new DOMParser().parseFromString(t, "text/html"); });
      bilSidor[url].catch(function () { delete bilSidor[url]; });
    }
    return bilSidor[url];
  }
  // Delarna av sidan: text som tonas, och block som glider till sin nya plats.
  function bilDelar() {
    var main = document.querySelector("[data-car]"), box = $("bil-svep"), intro = box.parentNode, price = $("car-price");
    var kids = [].slice.call(intro.children).filter(function (e) { return e !== box && e.tagName !== "SCRIPT"; });
    return { text: kids.concat([].slice.call(price.children), [].slice.call(main.querySelectorAll(".more"))),
      rubrik: intro.querySelector("h1"), box: box, under: kids.filter(function (e) { return box.compareDocumentPosition(e) & 4; }), price: price };
  }
  function bytBil(doc, url, calm, focus) {
    var old = document.querySelector("[data-car]"), ny = doc.querySelector("[data-car]"), a = bilDelar();
    var top = function (e) { return e.getBoundingClientRect().top; };
    var y = window.scrollY, box0 = top(a.box), price0 = top(a.price), dold = a.rubrik.getBoundingClientRect().bottom < 64;
    bilNr++;
    document.title = doc.title;
    ["link[rel=canonical]", "meta[name=description]", "meta[property='og:url']", "meta[property='og:title']", "meta[property='og:description']", "meta[property='og:image']"].forEach(function (q) {
      var x = document.querySelector(q), n = doc.querySelector(q);
      if (x && n) x.replaceWith(document.importNode(n, true));
    });
    // Ersätter sidan i historiken, så att bakåt går till Alla elbilar och inte genom varje bil man svept förbi.
    history.replaceState(null, "", url.replace(/\.html$/, ""));
    old.replaceWith(document.importNode(ny, true));
    bilSvep(true); bilPris();
    var b = bilDelar();
    window.scrollTo({ top: y, behavior: "instant" });
    // Är rubriken bortskrollad ligger bilen kvar exakt där den var. Annars glider den till sin nya höjd.
    if (dold) window.scrollBy({ top: top(b.box) - box0, behavior: "instant" });
    if (focus) $("bil-svep").querySelector(focus).focus({ preventScroll: true });
    var live = $("bil-live");
    if (!live) {
      live = document.createElement("p");
      live.id = "bil-live"; live.className = "visually-hidden"; live.setAttribute("role", "status");
      document.body.append(live);
    }
    live.textContent = b.rubrik.textContent;
    if (window.goatcounter && window.goatcounter.count) window.goatcounter.count();
    if (calm) return;
    var t = { duration: 380, easing: "cubic-bezier(.22, .9, .3, 1)" };
    var glid = function (e, d) { if (Math.abs(d) >= 1) e.animate([{ translate: "0 " + d + "px" }, { translate: "0 0" }], t); };
    var dBox = box0 - top(b.box), dPrice = price0 - top(b.price);
    glid(b.box, dBox);
    b.under.forEach(function (e) { glid(e, dBox); });
    glid(b.price, dPrice);
    b.text.forEach(function (e) { e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" }); });
  }
  function bilSvep(svept) {
    var box = $("bil-svep"), page = document.querySelector("[data-car]"), here = page && findCar(page.getAttribute("data-car"));
    if (!box || !here || !window.PointerEvent || !box.animate) return;
    var stage = box.querySelector(".swipe-stage"), mid = stage.querySelector(".car-img");
    var links = [box.querySelector(".prev"), box.querySelector(".next")];
    var calm = matchMedia("(prefers-reduced-motion: reduce)");
    var EASE = "cubic-bezier(.22, .9, .3, 1)", SEEN = "elladda-svep";
    var sides = null, drag = null, finish = null, blockClick = false, leaving = false, width = 1;

    // Lägger grannbilarna på plats. De hämtas i förväg så att de finns när man börjar svepa.
    function prepare() {
      if (!sides) sides = links.map(function (l) {
        var i = document.createElement("img");
        i.className = "car-img swipe-side"; i.alt = ""; i.width = 600; i.height = 250; i.draggable = false;
        i.src = "bilder/" + l.getAttribute("data-bild") + ".webp";
        stage.append(i);
        return i;
      });
      width = mid.offsetWidth * .92 || 1;
    }
    function look(offset) {
      var d = Math.min(1, Math.abs(offset));
      return { transform: "translateX(" + (offset * width).toFixed(1) + "px) scale(" + (1 - .3 * d).toFixed(3) + ")", opacity: String(+(1 - .85 * d).toFixed(3)) };
    }
    // p: hur långt bytet har kommit, -1 (nästa bil i mitten) till 1 (föregående i mitten).
    function parts(p) { return [[mid, look(p)], [sides[0], look(p - 1)], [sides[1], look(p + 1)]]; }
    function place(p) { parts(p).forEach(function (x) { Object.assign(x[0].style, x[1]); }); }
    function rest() { [mid].concat(sides || []).forEach(function (el) { el.style.transform = el.style.opacity = ""; }); }
    function glide(from, to, ms, done) {
      var start = parts(from), end = parts(to), ended = false;
      var anims = start.map(function (x, i) { return x[0].animate([x[1], end[i][1]], { duration: ms, easing: EASE, fill: "both" }); });
      finish = function () {
        if (ended) return;
        ended = true; finish = null;
        done();
        anims.forEach(function (n) { n.cancel(); });
      };
      anims[0].onfinish = finish;
      setTimeout(function () { if (!ended && finish) finish(); }, ms + 250); // om fliken var gömd
    }
    function seen() { try { localStorage.setItem(SEEN, "1"); } catch (e) { /* ok */ } }
    function leave(step, from, ms, focus) {
      if (leaving) return;
      leaving = true;
      seen();
      var i = step > 0 ? 1 : 0, url = links[i].href, framme = false, bild = new Image();
      bild.src = sides[i].src;
      // Sidan och bilden hämtas medan bilen glider, så att de är framme när bilen är det.
      var klar = !window.fetch || !window.DOMParser ? Promise.reject() :
        Promise.all([bilSida(url), bild.decode ? bild.decode().catch(function () { /* ok */ }) : null]).then(function (r) { return r[0]; });
      klar.catch(function () { /* hanteras i open */ });
      // Går det inte att byta på plats öppnas sidan som vanligt.
      function ladda() { if (!framme) { framme = true; location.replace(url); } }
      function open() {
        if (!calm.matches) place(-step);
        var vakt = setTimeout(ladda, 5000);
        klar.then(function (doc) {
          if (framme) return;
          clearTimeout(vakt);
          // En ny version av sajten: ladda om, så att sida och skript hör ihop.
          var ver = function (d) { return [].map.call(d.querySelectorAll('script[src*="app.js"], script[src*="cars.js"], link[href*="style.css"]'), function (e) { return e.getAttribute("src") || e.getAttribute("href"); }).join(); };
          if (!doc.querySelector("[data-car] #bil-svep") || !doc.querySelector("#car-price") || ver(doc) !== ver(document)) return ladda();
          framme = true;
          bytBil(doc, url, calm.matches, focus);
        }).catch(function () { clearTimeout(vakt); ladda(); });
      }
      if (calm.matches) return open();
      bilDelar().text.forEach(function (e) { e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: Math.min(220, ms), easing: "ease-out", fill: "forwards" }); });
      glide(from, -step, ms, open);
    }
    function go(step) {
      while (finish && !leaving) finish();
      prepare();
      leave(step, 0, 420, box.contains(document.activeElement) && (step > 0 ? ".next" : ".prev"));
    }

    box.addEventListener("dragstart", function (e) { e.preventDefault(); });
    box.addEventListener("pointerdown", function (e) {
      blockClick = false;
      if (!e.isPrimary || e.button || leaving) return;
      while (finish) finish();
      prepare();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, p: 0, on: false, t: e.timeStamp, px: e.clientX, v: 0 };
    });
    box.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
        drag.on = true; drag.x += dx > 0 ? 8 : -8; dx = e.clientX - drag.x;
        try { box.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
        box.classList.add("drar");
        if (window.fetch && window.DOMParser) bilSida(links[dx < 0 ? 1 : 0].href).catch(function () { /* ok */ });
      }
      var dt = e.timeStamp - drag.t;
      if (dt > 0) { drag.v = .6 * (e.clientX - drag.px) / dt + .4 * drag.v; drag.t = e.timeStamp; drag.px = e.clientX; }
      drag.p = Math.max(-1, Math.min(1, dx / width));
      if (!calm.matches) place(drag.p);
    });
    function up(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag, fast = e.timeStamp - d.t < 80 ? d.v : 0;
      drag = null;
      box.classList.remove("drar");
      if (!d.on) return;
      blockClick = true;
      setTimeout(function () { blockClick = false; }, 350);
      var enough = e.type !== "pointercancel" && (Math.abs(d.p) > .28 || (Math.abs(fast) > .35 && fast * d.p > 0));
      if (enough) leave(d.p < 0 ? 1 : -1, d.p, Math.round(200 + 180 * (1 - Math.abs(d.p))));
      else if (calm.matches) rest();
      else glide(d.p, 0, 320, rest);
    }
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", up);
    box.addEventListener("click", function (e) {
      if (blockClick) { e.preventDefault(); blockClick = false; return; }
      var nav = e.target.closest(".swipe-nav");
      if (!nav || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // ny flik: som en vanlig länk
      e.preventDefault();
      go(nav === links[1] ? 1 : -1);
    });
    box.addEventListener("keydown", function (e) {
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      go(e.key === "ArrowRight" ? 1 : -1);
    });
    // Kommer man tillbaka hit med bakåtknappen ska bilen ligga i mitten igen.
    var nr = bilNr;
    addEventListener("pageshow", function (e) {
      if (!e.persisted || nr !== bilNr) return;
      leaving = false; rest();
      document.getAnimations().forEach(function (n) { if (n.effect && n.effect.getTiming().fill === "forwards") n.cancel(); });
    });
    if (svept) { prepare(); return; } // nästa svep kan komma direkt: grannbilarna hämtas på en gång
    // Första gången: bilen gungar till lite så att man ser att det finns fler bredvid.
    setTimeout(function () {
      if (drag || finish || leaving || nr !== bilNr) return;
      prepare();
      if (calm.matches || scrollY > 200) return;
      try { if (localStorage.getItem(SEEN)) return; } catch (e) { return; }
      seen();
      glide(0, -.2, 420, function () { glide(-.2, 0, 520, rest); });
    }, 1800);
  }

  // Bilsidorna: vad 20–80 % kostar med dagens elpris och när det är billigast. Räknas som i kalkylatorn,
  // med de val som är sparade där. Den sparade bilen ändras inte.
  var bilData = { data: null, area: "", tid: 0 };
  function bilPris() {
    var car = findCar(document.querySelector("[data-car]").getAttribute("data-car"));
    // Priserna följer med från förra bilen när man sveper, så att beloppet står där direkt.
    var data = bilData.data, dataArea = bilData.area, lastTry = bilData.tid, arrow = false, nr = bilNr;
    function saved() {
      try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; }
    }
    var area = saved().area || "", choosing = !area;
    function settings() {
      var o = saved(), n = function (v) { return parseFloat(String(v).replace(",", ".")); };
      var raw = typeof o.feesRaw === "string" ? n(o.feesRaw) : o.fees === 0 && !o.feesV ? NaN : n(o.fees);
      var pick = String(o.powerSel || ""), own = pick === "custom";
      var box = own ? Math.min(400, Math.max(.5, n(o.powerCustom) || 11)) : ["2.3", "3.7", "7.4", "22"].indexOf(pick) < 0 ? 11 : +pick;
      var s = {
        area: area, car: car.id, battery: car.kwh, from: 20, to: 80, vat: true, kwhPerMil: car.mil,
        losses: o.losses !== false, winter: o.winter === true, winterLevel: o.winterLevel || "mild",
        fees: raw >= 0 && raw <= 500 && (o.feesEgen === 2 || !arStdAvgift(raw)) ? raw : stdAvgift(area), feesEgen: o.feesEgen === 2,
        contract: o.contract === "fixed" || o.contract === "month" ? o.contract : "hour",
        contractFixed: isFinite(n(o.contractFixedRaw)) ? Math.max(0, n(o.contractFixedRaw)) : null,
        effekt: o.effekt === true, effektBolag: o.effektBolag, effektEgen: isFinite(n(o.effektEgenRaw)) ? Math.max(0, n(o.effektEgenRaw)) : null, effektSakring: o.effektSakring, effektHus: o.effektHus, varme: o.varme, varmeKw: +o.varmeKw || null,
        milPerMonth: o.milPerMonth == null ? 125 : +o.milPerMonth || 0
      };
      bilVer = o.powerVer === car.id ? car.id : "";
      return sattEffekt(s, car, box, own, o.powerDc === true);
    }
    function say(id, t) { $(id).textContent = t; $(id).hidden = !t; }
    function basis(s) {
      var box = $("cp-basis"), b = document.createElement("button");
      var key = [s.area, s.contract, s.power, s.fees, s.winter && s.winterLevel, s.effekt && s.effektBolag, s.effektSakring, s.effekt && s.effektHus, s.varme, s.varmeKw].join("|");
      if (box.getAttribute("data-key") === key) return;
      box.setAttribute("data-key", key);
      b.type = "button"; b.className = "link-btn"; b.textContent = "Byt elområde";
      b.addEventListener("click", function () {
        choosing = true; draw();
        ($("cp-area").querySelector("input:checked") || $("cp-area").querySelector("input")).focus();
      });
      var parts = [s.contract === "fixed" ? "ditt fasta pris" : (s.contract === "month" ? "månadens snittpris i " : "elpriset i ") + s.area, num(s.power) + "\u00a0kW"];
      if (s.fees) parts.push(num(s.fees, 1) + "\u00a0öre/kWh i\u00a0avgifter");
      if (s.winter) parts.push(winterOf(s).text.replace(" ", "\u00a0"));
      if (effektPris(s, stockholmDate(new Date()))) parts.push("effektavgiften vid valet av tid");
      box.textContent = "Räknat på " + parts.slice(0, -1).join(", ") + " och " + parts[parts.length - 1] + ". ";
      box.append(b);
    }
    function draw() {
      var s = settings();
      renderCarUse(s);
      var ask = choosing;
      $("cp-area").hidden = !ask;
      $("cp-result").hidden = $("cp-basis").hidden = ask;
      if (ask) { $("best-title").textContent = "Ladda från 20 till 80 %"; return; }
      basis(s);
      if (!data || dataArea !== area) return;
      var now = Date.now(), slots = data.slots, energy = s.battery * .6 / lossFactor(s), title = "Ladda från 20 till 80 %";
      if (s.fullt) {
        $("best-title").textContent = title;
        $("cost-best").textContent = "–";
        say("best-mil", ""); say("best-time", ""); say("cost-best-sub", fulltText(s));
        return;
      }
      if (s.contract !== "hour") {
        if (s.contract === "month") loadMonthFile();
        var price = contractPrice(s, data);
        if (price != null) {
          $("best-title").textContent = title + (s.contract === "fixed" ? " med ditt fasta pris" : " med ditt månadspris");
          medEffekt(s, data.today, energy);
          var nu = simulate(slots, now, energy, s), jamn = Object.assign({}, s, { jamnt: true });
          var run = cheapestRun(slots, jamn, now, energy, simulate(slots, now, energy, jamn), null, false), extra = run ? run.extra : 0;
          setVal($("cost-best"), energy * price + extra, kr);
          setPerMil("best-mil", price + extra / energy, s);
          say("best-time", "Samma elpris dygnet runt");
          say("cost-best-sub", "Laddningen tar ca " + duration(nu ? (nu.end - nu.start) / 3.6e6 : energy / s.power) + "." + hogText(s, data.today, energy * price, nu, run));
          return;
        }
        if (s.contract === "month" && !(monthFile && monthFile.failed)) return; // ritas om när månadens snitt är hämtat
      }
      medEffekt(s, data.today, energy);
      var nowRun = simulate(slots, now, energy, s), best = cheapestRun(slots, s, now, energy, nowRun, null, false);
      $("best-title").textContent = title;
      if (!best) {
        $("cost-best").textContent = "–";
        say("best-mil", ""); say("best-time", "");
        say("cost-best-sub", "Elpriserna räcker inte hela laddningen." + (data.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl.\u00a013."));
        return;
      }
      setVal($("cost-best"), best.cost, kr);
      setPerMil("best-mil", best.cost / energy, s);
      var span = cheapSpan(slots, s, now, best, energy, null), isNow = best.start.getTime() <= now + 1000, today = data.today;
      var spanNow = span && span.start.getTime() <= now + 1000, senast = span && clockAt(span.latest, spanNow ? new Date(now) : span.start, today);
      say("best-time", span ? "Billigast " + spanText(span, now, today) :
        isNow ? "Billigast att ladda nu" : "Billigast " + dayWord(best.start, today) + " kl. " + passText(best, today));
      say("cost-best-sub", (span && !spanNow ? "Börja senast " + senast + ". " : "") + "Laddningen tar ca " + duration((best.end - best.start) / 3.6e6) +
        (spanNow ? " och är klar senast " + clockAt(span.end, new Date(now), today) : "") + "." +
        // Beloppet gäller den allra billigaste tiden, inte hela den gröna raden.
        (span ? " Allra billigast " + (isNow ? "nu" : "kl.\u00a0" + passText(best, today)) + ", annars högst " + extraKr(span) + " dyrare." : "") +
        (nowRun && nowRun.cost - best.cost > (span ? Math.max(5, span.extra) : 1) ? " Laddar du nu kostar det " + kr(nowRun.cost) + "." : "") +
        (data.hasTomorrow ? "" : " Nattens priser kommer " + (hourOf(new Date(now)) < 13 ? "runt kl.\u00a013" : "snart") + "."));
    }
    function load() {
      if (!area) return;
      var a = area;
      lastTry = Date.now();
      loadPrices(a).then(function (d) {
        if (nr === bilNr && a === area) { data = d; dataArea = a; bilData = { data: d, area: a, tid: lastTry }; draw(); }
      }).catch(function () {
        if (nr !== bilNr || a !== area || (data && dataArea === a && data.today === stockholmDate(new Date()))) return;
        data = null;
        $("cost-best").textContent = "–";
        say("best-mil", ""); say("best-time", "");
        say("cost-best-sub", "Elpriserna kunde inte hämtas just nu. Försök igen om en stund.");
      });
    }
    $("cp-area").addEventListener("change", function (e) {
      area = e.target.value;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign(saved(), { area: area }))); } catch (err) { /* privat läge */ }
      draw(); load();
    });
    // Ett klick väljer och stänger. Med piltangenterna bläddrar man bara, och Enter stänger.
    $("cp-area").addEventListener("keydown", function (e) {
      arrow = e.key.indexOf("Arrow") === 0;
      if (e.key === "Enter" && area) close();
    });
    $("cp-area").addEventListener("pointerdown", function () { arrow = false; });
    $("cp-area").addEventListener("click", function (e) {
      if (!arrow && e.target.name === "cp-area") setTimeout(close, 0);
    });
    function close() {
      var focused = $("cp-area").contains(document.activeElement);
      choosing = false; draw();
      if (focused) $("cp-basis").querySelector("button").focus({ preventScroll: true });
    }
    function tick() {
      var stale = !data || dataArea !== area || (!data.hasTomorrow && Date.now() - lastTry > 9e5) || data.today !== stockholmDate(new Date());
      if (stale) { cache = {}; load(); }
      draw();
    }
    var on = area && $("cp-area").querySelector('input[value="' + area + '"]');
    if (on) on.checked = true;
    redraw = draw;
    draw();
    if (!data || dataArea !== area) load();
    var klocka = setInterval(function () { if (nr === bilNr) tick(); else clearInterval(klocka); }, 6e4);
    document.addEventListener("visibilitychange", function () { if (nr === bilNr && !document.hidden) tick(); });
    addEventListener("pageshow", function (e) { if (e.persisted && nr === bilNr) { area = saved().area || area; choosing = !area; tick(); } });
  }

  // ---------- Två elbilar ----------

  var twoPick = false; // sökrutan för den andra bilen är framme
  // Samma inställningar som den första bilen, men den andra bilens batteri, förbrukning och laddare.
  // ---------- Effektavgift ----------
  // Nätbolagens effektavgifter för villor med vanlig säkring, inkl. moms, enligt deras prislistor december 2026.
  // Se över i januari. delar: [kr/kW nov–mars, kr/kW apr–okt, timmar som räknas (från, till), saknas = hela dygnet].
  // vardag: tiderna gäller bara måndag–fredag, och inte röda dagar, julafton eller nyårsafton. skar: inte heller skärtorsdagen.
  // lank: nätbolagets sida med priser.
  // sammaDygn: prislistan säger bara "tre högsta timvärdena", så flera timmar från samma dygn får räknas.
  // normaltid: tiderna gäller vintertid året runt, så de ligger en timme senare på klockan under sommartid. alternativ: nätbolaget har två prislistor, och det här är standardprislistan.
  // hogTid: överföringen kostar mer (kr/kWh) mellan två klockslag på vardagar november–mars, utöver den vanliga avgiften som besökaren fyller i.
  // nivaer: avtalet har en effektnivå i kW som gäller dygnet runt.
  // omr: elområdet där nätet ligger. n: hur många av månadens högsta timmar som ger snittet (från olika dagar). nytt: gäller från 2027.
  var EFFEKT = {
    btea: { lank: "https://www.btea.se/elnat/elnatspriser", sammaDygn: true, omr: "SE2", namn: "Btea", delar: [[110, 0, [6, 12], [16, 21]], [30, 15, [12, 16], [21, 6]]], n: 3, sommarHelaDygnet: true,
      text: "110 kr/kW kl. 6–12 och 16–21 och 30 kr/kW övrig tid, 15 kr/kW april–oktober" },
    falbygden: { lank: "https://falbygdensenergi.se/privat/vart-elnat/elnatsavgifter-samt-villkor", omr: "SE3", namn: "Falbygdens Energi", delar: [[45, 45], [65, 0, [7, 19]]], n: 1, vardag: true, skar: true, text: "45 kr/kW, och november–mars 65 kr/kW till för vardagar kl. 7–19",
      nytt: { delar: [[50, 50], [70, 0, [7, 19]]], text: "50 kr/kW, och november–mars 70 kr/kW till för vardagar kl. 7–19" } },
    falu: { lank: "https://fev.se/el/elnat/elnatspriser-privat.html", lagenhet: true, omr: "SE3", namn: "Falu Energi & Vatten", delar: [[75, 0, [7, 19]]], n: 3, vardag: true, text: "75 kr/kW vardagar kl. 7–19, november–mars" },
    goteborg: { lank: "https://www.goteborgenergi.se/privat/elnat/elnatspriser", omr: "SE3", namn: "Göteborg Energi", delar: [[49, 49]], n: 3, text: "49 kr/kW, hela dygnet", nytt: { delar: [[53, 53]], text: "53 kr/kW, hela dygnet" } },
    goteborgtid: { lank: "https://www.goteborgenergi.se/privat/elnat/valj-tidsindelad-elnatsavgift", normaltid: true, omr: "SE3", namn: "Göteborg Energi, tidsindelad", nivaer: [6, 10, 14, 43], delar: [[135, 0, [7, 20]]], n: 3, vardag: true, text: "135 kr/kW helgfria vardagar kl. 7–20 (kl. 8–21 under sommartid), november–mars",
      nytt: { delar: [[147, 0, [7, 20]]], text: "147 kr/kW helgfria vardagar kl. 7–20 (kl. 8–21 under sommartid), november–mars" } },
    nacka: { lank: "https://www.nackaenergi.se/kundservice-och-faq/elnatspris/2027-priser-privatperson", sammaDygn: true, hogTid: [.276, 6, 22], omr: "SE3", namn: "Nacka Energi", delar: [[56.52, 56.52]], n: 3, text: "56,52 kr/kW, hela dygnet",
      nytt: { delar: [[56.52, 56.52]], text: "56,52 kr/kW, hela dygnet" } },
    partille: { lank: "https://partilleenergi.se/elnat/", normaltid: true, omr: "SE3", namn: "Partille Energi", delar: [[33.5, 33.5, [7, 21]]], n: 3, text: "33,50 kr/kW kl. 7–21, och kl. 8–22 under sommartid",
      nytt: { delar: [[36, 36, [7, 21]]], text: "36 kr/kW kl. 7–21, och kl. 8–22 under sommartid" } },
    sollentuna: { lank: "https://www.seom.se/elnat/priser-och-villkor/", omr: "SE3", namn: "Sollentuna Energi & Miljö", delar: [[145, 72.5, [7, 19]]], n: 3, vardag: true, text: "145 kr/kW november–mars och 72,50 kr/kW april–oktober, vardagar kl. 7–19",
      nytt: { delar: [[151.25, 75, [7, 19]]], text: "151,25 kr/kW november–mars och 75 kr/kW april–oktober, vardagar kl. 7–19" } },
    katrineholm: { lank: "https://tekniskaverken.se/privat/elnat/priser-2027", alternativ: true, omr: "SE3", namn: "Tekniska verken Katrineholm", delar: [[66, 34]], n: 5, text: "66 kr/kW november–mars och 34 kr/kW april–oktober, hela dygnet",
      nytt: { delar: [[66, 34]], text: "66 kr/kW november–mars och 34 kr/kW april–oktober, hela dygnet" } },
    linkoping: { lank: "https://tekniskaverken.se/privat/elnat/priser-2027", alternativ: true, omr: "SE3", namn: "Tekniska verken Linköping", delar: [[45, 23]], n: 5, text: "45 kr/kW november–mars och 23 kr/kW april–oktober, hela dygnet",
      nytt: { delar: [[45, 23]], text: "45 kr/kW november–mars och 23 kr/kW april–oktober, hela dygnet" } },
    telge: { lank: "https://www.telge.se/elnat/priser-abonnemang/elnatspriser/", omr: "SE3", namn: "Telge Nät", delar: [[125.1, 0, [7, 20]]], n: 5, vardag: true, text: "125,10 kr/kW vardagar kl. 7–20, november–mars",
      nytt: { delar: [[128.5, 0, [7, 20]]], text: "128,50 kr/kW vardagar kl. 7–20, november–mars" } },
    vaxjo: { lank: "https://www.veab.se/privat/elnat/elnatsavgift/", omr: "SE4", namn: "Växjö Energi", delar: [[90, 0, [7, 20]]], n: 3, vardag: true, text: "90 kr/kW vardagar kl. 7–20, november–mars",
      nytt: { delar: [[100, 0, [7, 20]]], text: "100 kr/kW vardagar kl. 7–20, november–mars" } }
  };
  var EFFEKT_INGEN = { ellevio: "Ellevio", eon: "E.ON", jonkoping: "Jönköping Energi", kraftringen: "Kraftringen",
    malarenergi: "Mälarenergi", molndal: "Mölndal Energi", vattenfall: "Vattenfall", oresundskraft: "Öresundskraft" };
  var ANDEL_KVART = { vaxjo: true }; // en del av överföringen följer varje kvarts elpris, se OVERFORING_ANDEL
  var SAKRINGAR = [16, 20, 25, 35]; // A, som i listan för huvudsäkring
  var HUS_TOPP = 5, HUS_NATT = 1; // kW, som i guiden om effektavgift
  // Elöverföring i öre/kWh inkl. moms för villor med vanlig säkring: [2026, 2027]. Från prislistorna i december 2026, lästa via sökträffar.
  // nacka, linkoping, katrineholm, vaxjo och kraftringen: 2027 års pris läst i nätbolagens egna prislistor 2027-01-02.
  // eon: från jämförelsesajter, inte E.ON:s egen lista. falbygden: 2027 års pris båda åren.
  var OVERFORING = { btea: [5, 5], falbygden: [37.2, 37.2], falu: [11.25, 11.25], goteborg: [23, 24.5], goteborgtid: [6.5, 7], nacka: [9.2, 9.2], partille: [31.25, 32],
    sollentuna: [5, 6], katrineholm: [18.3, 20.4], linkoping: [14.9, 16.7], telge: [7, 7.5], vaxjo: [1.78, .25], ellevio: [26, 27.2], eon: [26.3, 26.3], jonkoping: [29.29, 29.29],
    kraftringen: [20, 13.5], malarenergi: [54, 50.5], molndal: [5.4, 5.4], vattenfall: [44.5, 46.5], oresundskraft: [17, 15.5] };
  // Några tar också en andel av elpriset (procent av priset med moms). Den räknas på SPOT_SNITT, ungefär snittet i SE4 det senaste året.
  // Växjö tar andelen på varje kvarts pris (ANDEL_KVART), och då räknas skillnaden mot snittet in i varje laddning. Öresundskraft
  // räknar på månadens snittpris. Kraftringen räknar också på elpriset när elen används, men här används snittet.
  // Växjö skriver 14 % inkl. moms av börspriset utan moms, alltså 11,2 % av priset med moms (stämmer med deras utfall oktober–december 2026).
  // Skillnaden mot SPOT_SNITT i kr/kWh för ett elpris med moms.
  function natRorligt(s, pris) { return s.natAndel ? s.natAndel / 100 * (pris - SPOT_SNITT / 100) : 0; }
  var EON_LITEN = 91.75; // E.ON Syd, 16 A och högst 8 000 kWh om året, 2026. Från en granskning och Elpris24, inte E.ON:s egen lista.
  var OVERFORING_ANDEL = { vaxjo: [9.32, 11.2], kraftringen: [5, 11.8], oresundskraft: [5.57, 7.5] }, SPOT_SNITT = 150, PASLAG = 9; // öre/kWh inkl. moms
  var feesEgen = false; // besökaren har skrivit in ett eget belopp, och då ändras det aldrig
  // Nätavgift, energiskatt och påslag hos det valda nätbolaget, eller null när inget är valt.
  function natAvgift(bolag, area, today) {
    var o = OVERFORING.hasOwnProperty(bolag) && OVERFORING[bolag], i = today >= "2027" ? 1 : 0, m = Number(today.slice(5, 7));
    if (!o) return null;
    var nat = o[i], andel = OVERFORING_ANDEL[bolag];
    if (bolag === "btea") nat = m === 12 || m < 3 ? 5 : m === 3 || m === 11 ? 3.75 : 2.5;
    if (bolag === "eon" && area === "SE4") nat = 32.3; // Syd. Stockholm och Nord har 26,3
    if (andel) nat += andel[i] / 100 * SPOT_SNITT;
    // Btea ligger i Jämtland, där hushåll också har den lägre energiskatten.
    var skatt = (i ? 45.25 : 45) - (bolag === "btea" || area === "SE1" ? NORRSKATT : 0);
    return { namn: (EFFEKT[bolag] || {}).namn || EFFEKT_INGEN[bolag], nat: nat, skatt: skatt, andel: andel ? andel[i] : 0, fast: o[i], summa: Math.round((nat + skatt + PASLAG) * 10) / 10 };
  }
  function valdNatAvgift() {
    var bolag = $("effekt-bolag").value, area = (form.querySelector('input[name="area"]:checked') || {}).value || "";
    return !bolag || felOmrade({ effekt: true, effektBolag: bolag, area: area }) ? null : natAvgift(bolag, area, stockholmDate(new Date()));
  }
  // Förklaringen efter beloppet i "Så räknas kostnaden".
  function avgiftText() {
    var a = valdNatAvgift();
    return " öre/kWh för nätavgift" + (a && !feesEgen ? " hos " + a.namn : "") + ", energiskatt och påslag." +
      (a && !feesEgen && ANDEL_KVART[$("effekt-bolag").value] ? " Nätavgiften följer elpriset kvart för kvart, så beloppet är ett snitt." : "") +
      (a && feesEgen ? " Det är ditt eget belopp. Med priserna hos " + a.namn + " blir det ca " + num(a.summa, 1) + "\u00a0öre/kWh." : "");
  }
  // Priser som beror på kommun eller abonnemang, och som vi inte kan veta: en rad och en knapp under avgiftsfältet.
  function feesVal(s, nat) {
    var rad = function (text, knapp, belopp) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "link-btn"; b.textContent = knapp;
      b.addEventListener("click", function () {
        $("fees").value = Math.round(belopp * 10) / 10;
        feesEgen = true;
        render();
        $("fees").focus({ preventScroll: true });
      });
      $("fees-hint").append(document.createElement("br"), text + " ", b);
    };
    if (s.area === "SE2" && s.effektBolag !== "btea")
      rad("I Jämtland, Västerbotten och flera andra kommuner i norr är skatten 12\u00a0öre lägre.", "Räkna med lägre skatt", s.fees - NORRSKATT);
    if (nat && s.effektBolag === "eon" && /SE[34]/.test(s.area) && (!s.effektSakring || s.effektSakring === 16))
      rad("I E.ON:s område Syd, dit även Örebro hör, kostar nätet ca " + num(EON_LITEN, 1) + "\u00a0öre med 16\u00a0A och högst 8\u00a0000\u00a0kWh om året.", "Räkna med det priset", nat.summa - nat.nat + EON_LITEN);
  }
  // Fältet följer nätbolaget tills besökaren skriver in ett eget belopp.
  function fyllAvgift() {
    $("fees").defaultValue = String(stdAvgift((form.querySelector('input[name="area"]:checked') || {}).value));
    if (feesEgen) return;
    var a = valdNatAvgift(), v = a ? String(a.summa) : $("fees").defaultValue;
    if ($("fees").value !== v) $("fees").value = v;
  }

  function initEffekt() {
    var sel = $("effekt-bolag"), har = document.createElement("optgroup"), ingen = document.createElement("optgroup");
    har.id = "effekt-har";
    har.label = "Har effektavgift";
    ingen.label = "Ingen effektavgift för villor";
    Object.keys(EFFEKT).forEach(function (k) { har.append(new Option(EFFEKT[k].namn, k)); });
    Object.keys(EFFEKT_INGEN).forEach(function (k) { ingen.append(new Option(EFFEKT_INGEN[k], k)); });
    sel.append(har, ingen, new Option("Annat nätbolag", "annat"));
  }
  // Nätbolagen i det valda elområdet står först, de andra sist i listan.
  function sortEffekt(area) {
    var sel = $("effekt-bolag"), har = $("effekt-har"), andra = $("effekt-andra"), vald = sel.value;
    if (sel.getAttribute("data-omr") === area) return;
    sel.setAttribute("data-omr", area);
    if (!andra) {
      andra = document.createElement("optgroup");
      andra.id = "effekt-andra";
      andra.label = "Har effektavgift i andra elområden";
    }
    Object.keys(EFFEKT).forEach(function (k) {
      (!area || EFFEKT[k].omr === area ? har : andra).append(sel.querySelector('option[value="' + k + '"]') || andra.querySelector('option[value="' + k + '"]'));
    });
    har.label = "Har effektavgift" + (area ? " i " + area : "");
    har.hidden = !har.children.length;
    if (andra.children.length) sel.append(andra); else andra.remove();
    sel.value = vald;
  }
  // Nätbolaget och elområdet hör inte ihop: troligen har fel nätbolag blivit valt.
  function felOmrade(s) {
    var b = s.effekt && EFFEKT[s.effektBolag];
    return b && s.area && b.omr !== s.area ? b.namn + " har sitt elnät i " + b.omr + ", men du har valt " + s.area + ". Kontrollera att nätbolaget stämmer." : "";
  }
  // Avgiften gäller en hel månad. Säg vad som krävs, så att beloppet inte läses som per laddning.
  function villkor(p, s) {
    return "Effektavgiften betalas per månad, inte per laddning." + (s && s.andel < 1 ? " Beloppet är räknat på din körsträcka, " + antalPass(s) + "." :
      p && p.n > 1 && !p.sammaDygn ? " Beloppet gäller om du laddar så minst " + (p.n === 5 ? "fem" : "tre") + " dagar i månaden." : "");
  }
  function antalPass(s) { return s.pass < .95 ? "mindre än en laddning i månaden" : "ca " + num(s.pass, s.pass < 9.5 ? 1 : 0) + (Math.round(s.pass * 10) === 10 ? " laddning" : " laddningar") + " i månaden"; }
  // Så många kW klarar huvudsäkringen, trefas med jämn belastning. Tomt val: inget tak.
  function sakringKw(a) { return a > 0 ? a * .69 : Infinity; }
  // topp: husets högsta effekt utan elbilen. natt: på natten räknas 1 kW och uppvärmningen, eller mindre om toppen är lägre än så.
  // Husets last: hus är den högsta effekten och natt den vanliga, 1 kW och uppvärmningen. Ett hus drar som mest bara korta
  // stunder. Laddtiden räknas därför på den vanliga lasten dygnet runt, och effektavgiften på att toppen kan komma när som helst kl. 6–22.
  // Är den angivna toppen lägre än den angivna värmen och nattens 1 kW höjs den dit, annars är det nattens last som sänks.
  function husProfil(s) {
    var v = varmeEffekt(s), natt = HUS_NATT + v, egen = s.effekt && (EFFEKT[s.effektBolag] || s.effektBolag === "annat") && s.effektHus > 0 ? s.effektHus : 0;
    var hus = !egen ? HUS_TOPP + v : v && s.varmeKw > 0 ? Math.max(egen, natt) : egen;
    return { hus: hus, natt: Math.min(natt, hus), hojd: !!egen && hus > egen };
  }
  // Husets angivna högsta effekt kan inte vara större än vad huvudsäkringen släpper igenom.
  function husForHogt(s) {
    var tak = sakringKw(s.effektSakring);
    return s.effektHus > tak + .05 ? "Husets högsta effekt på " + num(s.effektHus) + "\u00a0kW är mer än en huvudsäkring på " + s.effektSakring + "\u00a0A klarar, ca " + num(tak) + "\u00a0kW. Ett av värdena stämmer inte." : "";
  }
  function husLast(h, topp, natt) { return h >= 22 || h < 6 ? Math.min(natt || HUS_NATT, topp) : topp; }
  // Snittet av månadens n högsta dygnstoppar. dygn: hur mycket ett laddpass höjer toppen varje dygn det ligger på.
  // Över midnatt ger ett pass två toppar. pass: laddningar i månaden; mellan två heltal räknas ett snitt av dem.
  function snittOkning(dygn, pass, n) {
    dygn = dygn.slice().sort(function (a, b) { return b - a; });
    var med = function (antal) {
      var kvar = n, sum = 0;
      dygn.forEach(function (v) { var k = Math.min(antal, kvar); sum += k * v; kvar -= k; });
      return sum / n;
    };
    if (pass >= n) return dygn[0] || 0;
    var hela = Math.floor(pass);
    return med(hela) + (pass - hela) * (med(hela + 1) - med(hela));
  }
  // Hur mycket ett laddpass höjer toppen varje dygn, för en del av avgiften (nr) och en fakturamånad (nasta: månaden efter skiftet).
  // timmar: en rad per timme med dygn (dag), klockslag (h), last i kW och ledig dag.
  // Den del av toppen som huset redan har räknas inte. Utanför natten antas huset dra som mest.
  function dygnToppar(p, nr, timmar, nasta) {
    var q = nasta ? p.nasta : p;
    if (!q) return [];
    var d = q.delar[nr], pris = d[q.vinter ? 0 : 1], tider = q.helaDygnet ? [] : d.slice(2), bas = 0, toppar = {};
    if (!pris) return [];
    var med = function (h) { return !tider.length || tider.some(function (t) { return t[0] < t[1] ? h >= t[0] && h < t[1] : h >= t[0] || h < t[1]; }); };
    for (var h = 0; h < 24; h++) if (med(h)) bas = Math.max(bas, husLast(h, p.hus, p.natt));
    timmar.forEach(function (x, i) {
      if (!!p.nasta && (typeof x.dag === "number" ? x.dag > 0 : x.dag.slice(0, 7) !== p.manad) !== nasta) return;
      // Tider i normaltid: timmen flyttas om klockan har ställts om sedan dygnet som tiderna räknades fram för.
      var h = q.skift == null || x.skift == null ? x.h : (x.h - x.skift + q.skift + 24) % 24, k = p.sammaDygn ? i : x.dag;
      if (med(h) && !(q.vardag && tider.length && x.ledig)) toppar[k] = Math.max(toppar[k] || 0, pris * (Math.min(x.last, p.tak) - bas));
    });
    return Object.keys(toppar).map(function (k) { return toppar[k]; });
  }
  // Hur mycket avgiften ökar av laster. Över ett månadsskifte är det summan av ökningen på de två fakturorna.
  // manad: bara den ena fakturan, 0 eller 1.
  function toppOkning(p, timmar, pass, manad) {
    return p.delar.reduce(function (sum, _, nr) {
      return sum + (manad === 1 ? 0 : snittOkning(dygnToppar(p, nr, timmar, false), pass, Math.max(1, p.n))) +
        (manad === 0 ? 0 : snittOkning(dygnToppar(p, nr, timmar, true), pass, Math.max(1, p.n)));
    }, 0);
  }
  // Två bilar som laddas olika ofta: bada är timmarna de dagar då båda laddas, en de dagar då bara den ena gör det.
  function tvaOkning(p, bada, en, passBada, passEn) {
    var n = Math.max(1, p.n);
    var med = function (a, b, i, j) { // i dagar med båda och j med den ena, de högsta först
      var kvar = n, sum = 0;
      a.map(function (v) { return [v, i]; }).concat(b.map(function (v) { return [v, j]; })).sort(function (x, y) { return y[0] - x[0]; })
        .forEach(function (x) { var k = Math.min(x[1], kvar); sum += k * x[0]; kvar -= k; });
      return sum / n;
    };
    var i = Math.min(n, Math.floor(passBada)), j = Math.min(n, Math.floor(passEn)), di = i < n ? passBada - i : 0, dj = j < n ? passEn - j : 0;
    return p.delar.reduce(function (sum, _, nr) {
      return sum + [false, true].reduce(function (s, m) {
        var a = dygnToppar(p, nr, bada, m), b = dygnToppar(p, nr, en, m);
        return s + (1 - di) * (1 - dj) * med(a, b, i, j) + di * (1 - dj) * med(a, b, i + 1, j) + (1 - di) * dj * med(a, b, i, j + 1) + di * dj * med(a, b, i + 1, j + 1);
      }, 0);
    }, 0);
  }
  // Timmarna när laster laddas efter varandra från ett klockslag. kw: bilens del av toppen per klockslag, när säkringen gör att den varierar.
  function lastTimmar(p, laster, start) {
    var timmar = [], i = 0, rest = 0, kvar = laster[0].power * laster[0].hours;
    for (var k = 0; k < 48 && i < laster.length; k++) {
      var h = (start + k) % 24, tid = 1, kwh = 0;
      while (tid > 1e-9 && i < laster.length) {
        var kw = laster[i].power, del = Math.min(tid, kvar / kw);
        var x = bilensTimme(laster[i].kw || kw, h, kw, del, tid, rest);
        kwh += x.kwh; rest = x.rest; tid -= del; kvar -= del * kw;
        if (kvar <= 1e-9) { rest = 0; if (++i < laster.length) kvar = laster[i].power * laster[i].hours; }
      }
      timmar.push({ dag: Math.floor((start + k) / 24), h: h, last: husLast(h, p.hus, p.natt) + kwh });
    }
    return timmar;
  }
  function effektOkning(p, laster, start, pass) { return toppOkning(p, lastTimmar(p, laster, start), pass); }
  // Avgiften som gäller för de valda inställningarna, eller null.
  // nasta: den nya månadens pris och tider, för en laddning över ett månadsskifte.
  function effektPris(s, today, utanNasta) {
    var bolag = EFFEKT[s.effektBolag], egen = s.effektBolag === "annat" && s.effektEgen != null;
    if (!s.effekt || !(bolag || egen) || felOmrade(s)) return null; // fel elområde: ingen avgift förrän nätbolaget stämmer
    var manad = Number(today.slice(5, 7)), vinter = manad >= 11 || manad <= 3, profil = husProfil(s);
    var nytt = bolag && today >= "2027" && bolag.nytt;
    var delar = egen ? [[s.effektEgen, s.effektEgen]] : (nytt || bolag).delar, imorgon = addDays(today, 1);
    var skift = bolag && bolag.normaltid && stockholmHour(new Date(today + "T12:00:00Z")) === 14 ? 1 : 0;
    if (skift) delar = delar.map(function (d) {
      return d.slice(0, 2).concat(d.slice(2).map(function (t) { return [t[0] + 1, t[1] + 1]; }));
    });
    return { delar: delar, skift: bolag && bolag.normaltid ? skift : null, manad: today.slice(0, 7), nasta: !utanNasta && imorgon.slice(0, 7) !== today.slice(0, 7) ? effektPris(s, imorgon, true) : null,
      sammaDygn: !!(bolag && bolag.sammaDygn), lagenhet: !!(bolag && bolag.lagenhet), alternativ: !!(bolag && bolag.alternativ), hus: profil.hus, natt: profil.natt, egen: egen, vinter: vinter, tak: sakringKw(s.effektSakring), n: bolag ? bolag.n || 0 : 0,
      helaDygnet: !!(bolag && bolag.sommarHelaDygnet && !vinter), vardag: !!(bolag && bolag.vardag), skar: !!(bolag && bolag.skar), lank: bolag ? bolag.lank : "",
      namn: bolag ? bolag.namn : "", text: egen ? num(s.effektEgen) + " kr/kW, hela dygnet" : (nytt || bolag).text + " (" + (nytt ? "2027" : "2026") + ", inkl. moms)" };
  }
  // Lördag, söndag, röda dagar, julafton och nyårsafton. skar: skärtorsdagen också.
  function ledigDag(iso, skar) {
    var d = new Date(iso + "T12:00:00Z"), dag = d.getUTCDay(), y = d.getUTCFullYear();
    if (dag === 0 || dag === 6) return true;
    if (["01-01", "01-06", "05-01", "06-06", "12-24", "12-25", "12-26", "12-31"].indexOf(iso.slice(5)) >= 0) return true;
    // Påskdagen (Gauss, gäller 1900–2099): långfredagen är två dagar före och annandagen dagen efter.
    var a = y % 19, b = (19 * a + 24) % 30, c = (2 * (y % 4) + 4 * (y % 7) + 6 * b + 5) % 7, p = 22 + b + c;
    if (p === 57 || (p === 56 && b === 28 && a > 10)) p -= 7;
    var skillnad = Math.round((d - Date.UTC(y, 2, p, 12)) / 864e5);
    return skillnad === -2 || skillnad === 1 || skillnad === 39 || !!skar && skillnad === -3; // 39: Kristi himmelsfärd
  }
  var hogInfo = {};
  var timInfo = {}; // klockslag och ledig dag per timme, så att de bara räknas ut en gång
  // Varje timme i ett laddpass: dygnet, husets och bilens last och om det är en ledig dag.
  function passTimmar(start, end, power, skar, hus, natt) {
    var ut = [], t, key, i, x = { rest: 0 }, full = typeof power === "function" ? power.full : power;
    for (t = Math.floor(start / 3.6e6) * 3.6e6; t < end - 1000; t += 3.6e6) {
      key = t + (skar ? "s" : "");
      i = timInfo[key] || (timInfo[key] = { h: stockholmHour(new Date(t)), dag: stockholmDate(new Date(t)), ledig: ledigDag(stockholmDate(new Date(t)), skar) });
      var fran = Math.max(start, t);
      x = bilensTimme(power, i.h, full, (Math.min(end, t + 3.6e6) - fran) / 3.6e6, (t + 3.6e6 - fran) / 3.6e6, x.rest);
      ut.push({ t: t, h: i.h, skift: (i.h - new Date(t).getUTCHours() + 23) % 24, dag: i.dag, ledig: i.ledig,
        last: husLast(i.h, hus, natt) + x.kwh });
    }
    return ut;
  }
  // Timmarna i ett laddpass, eller i flera i följd: [[start, slut, kW], …].
  function foljdTimmar(p, delar) {
    var timmar = [];
    delar.forEach(function (d) {
      passTimmar(d[0], d[1], d[2], p.skar, p.hus, p.natt).forEach(function (x) {
        var sist = timmar[timmar.length - 1];
        if (sist && sist.t === x.t) sist.last += x.last - husLast(x.h, p.hus, p.natt); else timmar.push(x); // två bilar samma timme
      });
    });
    return timmar;
  }
  // Hur mycket avgiften ökar per månad av dem.
  function passOkning(p, delar, pass, manad) { return toppOkning(p, foljdTimmar(p, delar), pass, manad); }
  // Låter valet av laddtid ta hänsyn till effektavgiften. Avgiften gäller hela månaden, så den delas på månadens laddningar.
  // pass: laddningar i månaden med den egna körsträckan. andel: under 1 när de är färre än topparna som räknas.
  // Räknas snittet av tre dygn höjer en laddning på ett dygn det med en tredjedel, och utan körsträcka blir det ingen avgift alls.
  function harPris(p) { return !!p && p.delar.some(function (d) { return d[p.vinter ? 0 : 1]; }); }
  function medEffekt(s, today, energy) {
    var p = effektPris(s, today), bolag = p && EFFEKT[s.effektBolag];
    s.hogTid = bolag && bolag.hogTid || null;
    var fel = felOmrade(s), nat = s.effekt && !s.feesEgen && !fel && ANDEL_KVART[s.effektBolag] && natAvgift(s.effektBolag, s.area, today);
    s.natAndel = nat ? nat.andel : 0;
    s.pass = passFor(s, energy);
    s.andel = Math.min(1, s.pass / (p && !p.sammaDygn ? Math.max(1, p.n) : 1)); // timmar från samma dygn: en laddning räcker
    if (!p || !s.pass || !harPris(p) && !harPris(p.nasta)) return null; // ingen avgift så här års, eller ingen laddning
    s.avgift = function (delar) { return passOkning(p, delar, s.pass); };
    s.tva = function (delar, en, a, b) { return tvaOkning(p, foljdTimmar(p, delar), foljdTimmar(p, en), Math.min(a, b), Math.abs(a - b)); };
    // Vilken effektnivå i avtalet som passet behöver (0 är den lägsta).
    s.niva = bolag && bolag.nivaer ? function (delar) {
      var topp = p.hus;
      delar.forEach(function (d) { passTimmar(d[0], d[1], d[2], p.skar, p.hus, p.natt).forEach(function (x) { topp = Math.max(topp, x.last); }); });
      return bolag.nivaer.filter(function (x) { return x < Math.min(topp, p.tak) - .01; }).length;
    } : null;
    return p;
  }
  // Det extra som överföringen kostar per kWh i en prisperiod, för nätbolag med högre pris på dagtid (hogTid).
  function hogTidPris(h, start) {
    var i = hogInfo[+start]; // räknas ut en gång per prisperiod
    if (!i) {
      var dag = stockholmDate(start), m = Number(dag.slice(5, 7)), t = stockholmHour(start);
      i = { hog: (m >= 11 || m <= 3) && !ledigDag(dag) ? t : -1 };
      hogInfo[+start] = i;
    }
    return i.hog >= h[1] && i.hog < h[2] ? h[0] : 0;
  }
  // Valen under Uppvärmning, som de kallas i texterna. pump är luft-vatten, som hette Värmepump först.
  var VARME = { fjarr: "Värmen", berg: "Värmepumpen", pump: "Luft-vattenvärmepumpen", luft: "Luft-luftvärmepumpen och elelementen", franluft: "Frånluftsvärmepumpen och elpatronen", panna: "Elvärmen" };
  function varmeText(s) {
    var t = varmeTemp(s), kw = varmeEffekt(s);
    return VARME[s.varme] + " räknas till " + (s.varmeKw ? num(kw) + "\u00a0kW." : kw ? "ca " + num(kw) + "\u00a0kW vid " + String(t).replace("-", "\u2212") + "\u00a0°C." : "0\u00a0kW vid " + t + "\u00a0°C.");
  }
  function renderEffektNote(s) {
    $("effekt-bast").hidden = true; // fylls i av renderEffekt när det finns en bil och priser
    $("effekt-egen-field").hidden = s.effektBolag !== "annat";
    $("effekt-hus-field").hidden = !EFFEKT[s.effektBolag] && s.effektBolag !== "annat"; // spelar bara roll när det finns en avgift
    var sakr = s.effektSakring, profil = husProfil(s), kvar = sakr ? Math.max(0, sakr * .69 - profil.natt) : 0;
    $("varme-field").hidden = !sakr; // uppvärmningen spelar bara roll när den delar säkringen med bilen
    $("varme-kw-field").hidden = !sakr || !s.varme || s.varme === "fjarr"; // fjärrvärme, ved och pellets drar nästan ingen el
    $("varme-kw").placeholder = num(varmeEffekt(Object.assign({}, s, { varmeKw: null }))); // uppskattningen, som gäller när fältet är tomt
    $("varme-hint").textContent = !s.varme ? "Välj husets huvudsakliga uppvärmning. Ju mer el den drar, desto mindre blir över till bilen. Tills du valt räknar vi utan värmen, och då kan laddeffekten bli för hög." :
      s.varme === "fjarr" ? "Drar nästan ingen el, så den påverkar inte laddningen." :
      varmeText(s) + (kvar < 4.14 ? " Då räcker säkringen inte till trefasladdning hela natten." : " På natten räcker säkringen till ca " + num(kvar) + "\u00a0kW för bilen.") +
      (s.winter || s.varmeKw ? "" : " Slå på Räkna med temperatur om det är kallare.");
    // Det tomma fältet visar värdet som gäller, med uppvärmningen inräknad.
    var tomt = husProfil(Object.assign({}, s, { effektHus: null })).hus, v = varmeEffekt(s);
    $("effekt-hus").placeholder = num(tomt);
    var hus = $("effekt-hus-hint");
    if (!hus.hasAttribute("data-text")) hus.setAttribute("data-text", hus.textContent);
    hus.textContent = husForHogt(s) || (profil.hojd ? "Det är mindre än värmen på " + num(s.varmeKw) + "\u00a0kW och de " + num(HUS_NATT) + "\u00a0kW som huset drar på natten. Vi räknar därför med " + num(profil.hus) + "\u00a0kW. Kontrollera båda värdena." :
      hus.getAttribute("data-text") + num(tomt) + "\u00a0kW" + (v ? ": " + num(HUS_TOPP) + "\u00a0kW för huset och " + num(v) + "\u00a0kW för uppvärmningen." : "."));
    hus.classList.toggle("fel", !!husForHogt(s));
    sortEffekt(s.area);
    var hint = $("effekt-hint"), fel = felOmrade(s);
    if (!hint.hasAttribute("data-text")) hint.setAttribute("data-text", hint.textContent);
    var nat = valdNatAvgift();
    hint.textContent = fel || (s.effektBolag === "annat" ? "Fyll i nätavgiften och effektavgiften från fakturan för elnätet här under." :
      nat && feesEgen ? "Vi räknar med beloppet du själv har skrivit in under Nätavgift, skatt och påslag. Med priserna hos " + nat.namn + " blir det ca " + num(nat.summa, 1) + "\u00a0öre/kWh." :
      nat ? "Nätavgift, skatt och påslag räknas nu till " + num(nat.summa, 1) + "\u00a0öre/kWh, efter priserna hos " + nat.namn + "." : hint.getAttribute("data-text"));
  }
  // Steg i ampere som laddboxar och bilar brukar kunna ställas in på, samma som under "Egen". kW som jämförs när
  // en lägre laddeffekt kan sänka avgiften: på en trefasbox trefas, på en enfasbox eller i en enfasbil en fas.
  var TREFAS = [[6, 4.1], [8, 5.5], [10, 6.9], [13, 9], [16, 11]], ENFAS = [[10, 2.3], [13, 3], [16, 3.7], [20, 4.6], [25, 5.8], [32, 7.4]], TVAFAS = [[6, 2.8], [8, 3.7], [10, 4.6], [13, 6], [16, 7.4]];
  // Alla hela ampere däremellan, för sökningen efter den billigaste effekten.
  function ampere(fran, till, kw) { var ut = []; for (var a = fran; a <= till; a++) ut.push([a, Math.round(a * kw * 10) / 10]); return ut; }
  // En tvåfasbil på en trefasbox: 6–16 A på två faser, högst det som bilen tar.
  function tvafas(s, car) { return !!car && car.fas === 2 && faser(s.powerRaw, car, s.powerSel === "custom") === 2; }
  function tvaSteg(car, alla) { return (alla ? ampere(6, 16, .46) : TVAFAS).map(function (x) { return [x[0], Math.min(x[1], car.ac)]; }); }
  function effektSteg(s, car, alla) {
    car = version(car, s.powerSel === "custom");
    if (tvafas(s, car)) return tvaSteg(car, alla);
    if (car && car.fas) return alla ? ampere(16, 32, .23) : ENFAS.filter(function (x) { return x[0] >= 16; });
    return faser(s.powerRaw, car, s.powerSel === "custom") === 1 ? [[16, 3.7]] : alla ? ampere(6, 16, .69) : TREFAS;
  }
  // Laddeffekterna som går att svepa mellan i kortet. val: den som visas nu. fore: den som var vald innan ett byte, så att den går att välja igen.
  var effektVal = null, effektFore = null, effektSidor = null;
  // Stegen att jämföra med. En fas: de vanliga laddarna i ett vägguttag eller en laddbox.
  function effektBlad(s, car) {
    var v = version(car, s.powerSel === "custom");
    return faser(s.powerRaw, car, s.powerSel === "custom") === 1 && !(v && v.fas) ? [[10, 2.3], [16, 3.7], [32, 7.4]] : effektSteg(s, car);
  }
  // Nästa effekt åt ett håll: 1 är lägre och -1 högre. Från förslaget börjar man vid den valda effekten: 11, sedan 9, sedan 6,9.
  function nastaEffekt(dir) {
    var l = effektSidor.lista, i = effektSidor.i, ny = i + dir;
    var hogre = l.filter(function (x) { return x.power > effektSidor.vald + .05; }).length, lagre = l.filter(function (x) { return x.power >= effektSidor.vald - .05; }).length;
    if (!effektVal && !l[i].egen) { // förslaget, eller den effekt som nyss var vald, visas
      if (dir > 0 && lagre < l.length && lagre !== i) ny = lagre;
      if (dir < 0 && hogre > 0 && hogre - 1 !== i) ny = hogre - 1;
    }
    return l[(ny + l.length) % l.length];
  }
  function bladText(x) { return x.egen ? "Jämför med laddning kl. 17" : "Jämför med " + num(x.power) + " kW"; }
  // En lägre effekt föreslås bara om bilen blir klar till nästa gång klockan är sju efter det snabbare passet.
  function klarTill(slut) {
    for (var t = Math.ceil(slut / 3.6e6) * 3.6e6, i = 0; i < 25; i++, t += 3.6e6) if (stockholmHour(new Date(t)) === 7) return t;
    return slut;
  }
  function renderEffekt(s, data, slots, now, energy, best, ready, unsure) {
    var utanBil2 = dcSaknas(s); // då gäller kortet bara den första bilen
    var today = data.today, p = effektPris(s, today), ingen = EFFEKT_INGEN[s.effektBolag];
    $("effekt-card").hidden = !s.effekt;
    $("effekt-bast").hidden = true;
    [].forEach.call(document.querySelectorAll(".utan-effekt"), function (e) { e.hidden = !(p && s.pass); });
    if (!s.effekt) return;
    $("effekt-title").textContent = "Effektavgift" + (p && p.namn ? " hos " + p.namn : "") + (p && findCar(car2) && !utanBil2 ? " för båda bilarna" : "");
    $("effekt-cols").hidden = $("effekt-info").hidden = $("effekt-mer").hidden = !p;
    $("effekt-byt").hidden = $("effekt-lank").hidden = $("effekt-ver").hidden = true;
    if (p && !s.pass) {
      $("effekt-cols").hidden = $("effekt-info").hidden = $("effekt-mer").hidden = true;
      // Ingen månad att räkna på, men den här laddningen kan ändå höja månadens topp en gång.
      var engang = best ? Math.round(passOkning(p, [[best.start.getTime(), best.end.getTime(), kwTopp(s)]], 1)) : 0;
      $("effekt-rad").textContent = "Med 0 mil i månaden räknar vi inte med någon laddning varje månad. " + (!best ? "" : engang ? "Gör du ändå den här laddningen en gång, " + (best.start.getTime() <= now + 1000 ? "nu" : dayWord(best.start, today) + " kl.\u00a0" + hm(best.start)) + ", kan effektavgiften öka med upp till ca " + krHel(engang) + (p.nasta ? "." : " den månaden.") : "Gör du ändå den här laddningen en gång höjer den inte effektavgiften.") + " Fyll i hur långt du kör i inställningarna, så räknar vi ut avgiften för en vanlig månad.";
      return;
    }
    if (!p) {
      $("effekt-rad").textContent = felOmrade(s) ? felOmrade(s) + " Så länge räknar vi utan effektavgift." : ingen ? ingen + " tar ingen effektavgift av villor med vanlig säkring, enligt uppgifter från december 2026. Står det kr/kW på din faktura kan du välja Annat nätbolag." :
        "Fyll i priset per kW från fakturan för elnätet, så räknar vi ut avgiften.";
      return;
    }
    if (husForHogt(s)) {
      $("effekt-cols").hidden = $("effekt-info").hidden = $("effekt-mer").hidden = $("effekt-nav").hidden = $("effekt-ver").hidden = true;
      $("effekt-rad").textContent = husForHogt(s) + " Rätta värdet i inställningarna, så räknar vi ut avgiften.";
      return;
    }
    var c2 = utanBil2 ? null : findCar(car2), car = findCar(s.car), fast = s.contract === "hour" ? null : contractPrice(s, data);
    var last = function (x) { return { power: x.power, hours: x.battery * (x.to - x.from) / 100 / lossFactor(x) / x.power, kw: kwFor(x) }; };
    var s2 = c2 && twoSettings(s, c2), laster = [last(s)].concat(c2 ? [last(s2)] : []);
    // Två bilar: båda körs lika långt men laddas olika ofta. De laddas samma dagar så långt det går, och resten av dagarna laddas den ena ensam.
    var pass = [s.pass, c2 ? passFor(s2, laster[1].power * laster[1].hours) : 0], ofta = pass[1] > pass[0] ? 1 : 0;
    var fran = function (l, h) {
      return l.length < 2 ? effektOkning(p, l, h, s.pass) : tvaOkning(p, lastTimmar(p, l, h), lastTimmar(p, [l[ofta]], h), Math.min(pass[0], pass[1]), Math.abs(pass[0] - pass[1]));
    };
    var sen = !!(ready && ready.tooLate), ver = !!car && bilVer === car.id;
    // Ett förslag per laddeffekt: den billigaste tiden, eller från kl. 22 när nattens priser saknas.
    var forslag = function (power, visa) {
      var x = Object.assign({}, s, { power: power }), hours = energy / power, run;
      if (!unsure) {
        run = power === s.power ? best : cheapestRun(slots, x, now, energy, simulate(slots, now, energy, x), ready ? ready.at : null, false);
        if (run) return { power: power, avgift: run.avgift, run: run, kostnad: fast == null ? run.cost : energy * fast + run.extra };
        if (power !== s.power) return null;
      }
      if (power < s.power && (ready || !visa) && hours > ((ready ? hourOf(ready.at) : 7) + 2) % 24) return null; // hinner inte från kl. 22
      return { power: power, avgift: fran([{ power: power, hours: hours, kw: kwFor(x) }], 22), kostnad: 0 };
    };
    // Så hög effekt krävs i snitt dygnet runt för månadens körsträcka. En lägre kan aldrig vara bäst.
    var kravs = s.pass * energy / 720, racker = function (power) { return power >= kravs; };
    var manad = function (f) { return f.avgift + s.pass * f.kostnad; };
    var forLite = num(s.power) + "\u00a0kW räcker inte för " + num(s.milPerMonth, 0) + "\u00a0mil i månaden. Det ger högst " + num(720 * s.power, 0) + " av ca " + num(s.pass * energy, 0) + "\u00a0kWh, även om bilen laddar dygnet runt.";
    var tva = tvafas(s, car), egetSteg = function (box) { return ver || tva || [2.3, 3.7, 7.4, 11].indexOf(box) < 0; }; // väljs som Egen effekt
    var vald = forslag(s.power), lagst = vald, hogst = s.power;
    if (!c2 && !s.dcActive && !sen) effektSteg(s, car, true).slice().reverse().forEach(function (steg) {
      var box = steg[1], egen = egetSteg(box), bil = carPower(box, car, egen), power = sakradEffekt(s, bil, box, car, egen);
      hogst = Math.max(hogst, power);
      // En högre effekt kan vara bäst när laddboxen redan går på flera faser eller 16 A.
      var f = Math.abs(power - s.power) > .05 && (power < s.power || steg[0] <= 16) && Math.abs(bil - box) < .05 && power > box - .5 ? forslag(power) : null;
      if (f) { f.box = box; f.ampere = steg[0]; }
      // En lägre effekt föreslås bara när den spelar roll, och den högsta som räcker.
      if (f && f.power < s.power && f.run && vald.run && !ready && f.run.end.getTime() > klarTill(vald.run.end.getTime()) + 1000) return;
      if (f && (!!f.run === !!vald.run || !racker(s.power)) && racker(f.power) && (!racker(lagst.power) || manad(f) < manad(lagst) - 10)) lagst = f;
    });
    // Svaret syns också i inställningarna, bredvid säkringen och uppvärmningen.
    if (!c2 && !s.dcActive && !sen) {
      var vinst = Math.round(vald.avgift) - Math.round(lagst.avgift) + s.pass * (vald.kostnad - lagst.kostnad), sakrad = s.power < s.utanSakring - .05;
      var paus = sakrad && s.power < faser(s.powerRaw, car, s.powerSel === "custom") * 1.38 - .01; // under 6 A per fas
      $("effekt-bast").hidden = false;
      $("effekt-hogst").textContent = num(hogst) + "\u00a0kW";
      $("effekt-bast-kw").textContent = racker(lagst.power) ? num(lagst.power) + "\u00a0kW" : "–";
      $("effekt-bast-hint").textContent = !racker(s.power) ? forLite : paus ? "I snitt. Laddboxar behöver minst 6\u00a0A per fas, så laddningen pausas när värmen går för fullt." :
        lagst !== vald ? "Ca " + krHel(vinst) + " billigare i månaden än " + num(s.power) + "\u00a0kW." : sakrad ? "Så mycket räcker säkringen till, och det är billigast för dig." : "Det är den effekt du har valt, och den är billigast för dig.";
    }
    var byt = lagst !== vald, nyckel = [s.car, $("power").value, $("power-custom").value, $("power-dc").checked].join("/"), sidor = [];
    if (effektVal && effektVal.nyckel !== nyckel) effektVal = null; // bilen eller effekten är ändrad
    if (effektFore && effektFore.nyckel !== nyckel) effektFore = null;
    if (!c2 && !s.dcActive && !sen) {
      effektBlad(s, car).forEach(function (steg) {
        var box = steg[1], egen = egetSteg(box), bil = carPower(box, car, egen), power = sakradEffekt(s, bil, box, car, egen);
        if (Math.abs(bil - box) < .05 && power > box - .5 && Math.abs(power - s.power) > .05) sidor.push({ power: power, box: box, ampere: steg[0] });
      });
      if (byt && !sidor.some(function (x) { return Math.abs(x.power - lagst.power) < .05; })) sidor.push({ power: lagst.power, box: lagst.box, ampere: lagst.ampere });
      if (effektFore && !sidor.some(function (x) { return Math.abs(x.power - effektFore.power) < .05; })) sidor.push({ power: effektFore.power });
      if (!byt && sidor.length) sidor.push({ power: s.power, egen: true }); // kl. 17 mot den rekommenderade tiden
      sidor.sort(function (a, b) { return b.power - a.power; });
    }
    var hitta = function (power) { return sidor.filter(function (x) { return Math.abs(x.power - power) < .05; })[0]; };
    var sida = effektVal && hitta(effektVal.power) || effektFore && hitta(effektFore.power) || hitta(lagst.power) || null;
    var jfr = sida && !sida.egen ? forslag(sida.power, true) || { power: sida.power, saknas: true } : null;
    var par = jfr ? [vald, jfr] : null, bada = !!(jfr && jfr.run && vald.run);
    effektSidor = sida ? { lista: sidor, i: sidor.indexOf(sida), vald: s.power } : null;
    $("effekt-nav").hidden = !effektSidor || sidor.length < 2;
    if (!$("effekt-nav").hidden) {
      $("effekt-hogre").setAttribute("aria-label", bladText(nastaEffekt(-1)));
      $("effekt-lagre").setAttribute("aria-label", bladText(nastaEffekt(1)));
      $("effekt-prickar").textContent = "";
      sidor.forEach(function (x) { var i = document.createElement("i"); if (x === sida) i.className = "on"; $("effekt-prickar").append(i); });
    }
    var nar = function (f) {
      return f.run ? (f.run.start.getTime() <= now + 1000 ? "Nu–" + passText(f.run, today).split("–")[1] : cap(dayWord(f.run.start, today)) + " kl.\u00a0" + passText(f.run, today)) +
        (f.kostnad ? ". Laddningen " + kr(f.kostnad) : "") : "Från kl.\u00a022";
    };
    // Två bilar: samma tid som i schemat för båda bilarna, inte en laddning från kl. 22.
    var plan = c2 && !unsure ? twoPlan(s, data, slots, now) : null, planRun = plan && plan.both;
    var kvall = fran(laster, 17), natt = planRun ? planRun.avgift : c2 ? fran(laster, 22) : vald.avgift;
    var kol = par ? par.map(function (f) { return ["Med " + num(f.power) + "\u00a0kW" + (f === vald ? " (vald)" : byt && Math.abs(f.power - lagst.power) < .05 ? " (bäst)" : ""), f.avgift, f.saknas ? "" : nar(f), f.saknas]; }) :
      [[(p.vardag ? "Vardag från" : "Laddar från") + " kl.\u00a017", kvall, ""], [planRun ? (plan.sen ? "Laddar nu" : "Båda, rekommenderad tid") : vald.run && !c2 ? (sen ? "Laddar nu" : "Rekommenderad tid") : "Laddar från kl.\u00a022", natt,
        planRun ? nar({ run: planRun, kostnad: fast == null ? planRun.cost : 0 }) : vald.run && !c2 ? nar(vald) : ""]];
    // Över ett månadsskifte hamnar toppen på två fakturor: vad som ökar på var och en, för den tid som visas.
    var visad = jfr || vald, runda = visad.run, skifte = null;
    if (p.nasta && runda && !c2) {
      var bitar = [0, 1].map(function (m) { return passOkning(p, [[runda.start.getTime(), runda.end.getTime(), kwTopp(Object.assign({}, s, { power: visad.power }))]], s.pass, m); });
      if (bitar[0] >= .5 && bitar[1] >= .5) skifte = bitar;
    }
    var iMan = skifte ? " sammanlagt." : " i månaden.", manNamn = function (m) { return MONTHS[Number(m.slice(5)) - 1]; };
    kol.forEach(function (k, i) {
      var v = Math.round(k[1]), l = document.createElement("small"), n = document.createElement("small");
      $("effekt-h" + (i + 1)).textContent = k[0].replace("(bäst)", "");
      if (/\(bäst\)$/.test(k[0])) {
        var bast = document.createElement("span");
        bast.className = "bast";
        bast.textContent = "(bäst)";
        $("effekt-h" + (i + 1)).append(bast);
      }
      l.textContent = skifte && (par ? par[i] === visad : i === 1) ? "på två fakturor" : "per månad";
      n.textContent = k[2];
      $("effekt-v" + (i + 1)).textContent = k[3] ? "–" : v ? "+" + krHel(v) : krHel(0);
      $("effekt-v" + (i + 1)).append(l);
      if (k[2]) $("effekt-v" + (i + 1)).append(n);
    });
    var gratis = !harPris(p) && !harPris(p.nasta);
    var saknas = jfr && jfr.saknas;
    var avg = par && !saknas ? Math.round(vald.avgift) - Math.round(jfr.avgift) : 0, el = bada ? s.pass * (vald.kostnad - jfr.kostnad) : 0, netto = avg + el;
    var med = par ? "Med " + num(jfr.power) + "\u00a0kW " : "";
    $("effekt-rad").textContent = !c2 && !racker(s.power) ? forLite : gratis && !bada ? "Ingen effektavgift april–oktober." :
      saknas ? med + (ready ? "hinner bilen inte bli klar till kl.\u00a0" + s.ready + "." : "hinner laddningen inte klart inom de elpriser som finns.") :
      par ? med + (Math.abs(netto) < 1 ? "blir kostnaden ungefär densamma." : netto > 0 ? "sparar du ca " + krHel(netto) + iMan : "blir det ca " + krHel(-netto) + " dyrare" + iMan) :
      kvall > natt + .5 ? "Du sparar ca " + krHel(kvall - natt) + (skifte ? " sammanlagt" : " i månaden") + " på att inte ladda kl.\u00a017" + (p.vardag ? " på vardagar." : ".") :
      kvall >= .5 && !c2 && vald.run && !/^(2[23]|0[0-5])/.test(hm(vald.run.start)) ?
        "Avgiften blir lika stor " + (sen ? "om du laddar nu." : "vid den rekommenderade tiden.") + (fran(laster, 22) < natt - .5 ?
          " Från kl.\u00a022 blir den " + krHel(fran(laster, 22)) + (ready ? ", men då hinner bilen inte bli klar till kl.\u00a0" + s.ready : "") + "." : "") :
      kvall >= .5 && planRun ? "Avgiften blir lika stor vid den " + (plan.sen ? "tid ni laddar nu." : "rekommenderade tiden.") :
      kvall >= .5 ? (laster.reduce(function (h, l) { return h + l.hours; }, 0) > 8 ? "Laddningen hinner inte klart på natten, så avgiften blir lika stor." :
        "Avgiften blir lika stor på natten.") : "Laddningen höjer inte avgiften.";
    if (jfr) {
      $("effekt-byt").hidden = false;
      $("effekt-byt").textContent = "Räkna med " + num(jfr.power) + "\u00a0kW";
      $("effekt-byt").setAttribute("data-kw", sida.box || "");
      $("effekt-byt").toggleAttribute("data-egen", egetSteg(sida.box));
    }
    // Bilen kan ha en annan laddare än den vanliga, och då blir avgiften en annan: visa båda.
    var verEl = $("effekt-ver"), altBox = car && car.acAlt && !ver && !c2 && !s.dcActive && !sen ? altPower(s.powerRaw, car) : 0;
    verEl.textContent = "";
    if (altBox && altBox <= hogstEgen(Object.assign({}, car, { fas: car.acAlt > 7.4 ? 0 : 1, acAlt: 0 }), altBox, false)) {
      var x2 = sattEffekt(Object.assign({}, s), Object.assign({}, car, { ac: car.acAlt, fas: car.acAlt > 7.4 ? 0 : 1, enfas: 0, acAlt: 0 }), altBox, true, false);
      var run2 = unsure ? null : cheapestRun(slots, x2, now, energy, simulate(slots, now, energy, x2), ready ? ready.at : null, false), avg2 = Math.round(run2 ? run2.avgift : fran([last(x2)], 22));
      if (Math.abs(x2.power - s.power) > .05) verEl.append("Bilen finns med två olika laddare. Med den på " + num(car.acAlt) + "\u00a0kW blir effektavgiften " + (avg2 === Math.round(vald.avgift) ? "lika stor" : (avg2 ? "+" : "") + krHel(avg2) + " i stället för " + (Math.round(vald.avgift) ? "+" : "") + krHel(Math.round(vald.avgift))) +
        ", och laddningen tar ca " + duration(run2 ? (run2.end - run2.start) / 3.6e6 : energy / x2.power) + ". ", laddarKnapp(true, "Räkna med " + num(car.acAlt) + "\u00a0kW-laddaren", "effekt-ver"));
    } else if (ver && !c2) verEl.append("Räknat med bilens laddare på " + num(car.acAlt) + "\u00a0kW. ", laddarKnapp(false, "Räkna med vanlig laddare, " + num(car.ac) + "\u00a0kW", "effekt-ver"));
    verEl.hidden = !verEl.textContent;
    var topp = 0, over;
    if (runda) passTimmar(runda.start.getTime(), runda.end.getTime(), kwTopp(Object.assign({}, s, { power: visad.power })), p.skar, p.hus, p.natt).forEach(function (x) { topp = Math.max(topp, x.last); });
    over = topp > p.tak + .05;
    // En enda laddning kan ge ett annat svar än en vana: då räknas färre av månadens toppar.
    var gang = bada && s.pass > 1.05 ? par.map(function (f) { return f.kostnad + passOkning(p, [[f.run.start.getTime(), f.run.end.getTime(), kwTopp(Object.assign({}, s, { power: f.power }))]], 1); }) : null;
    var enKr = gang ? gang[1] - gang[0] : 0, battre = enKr > 0 ? vald : jfr;
    var en = Math.abs(enKr) > 1 && netto * enKr > 0 ? "Laddar du bara en gång i månaden är " + num(battre.power) + "\u00a0kW ca " + krHel(Math.abs(enKr)) + " billigare av de här två. " : "";
    var delas = bada && Math.round(Math.abs(el)) >= 1 ? "Effektavgiften blir " + (avg ? "ca " + krHel(Math.abs(avg)) + (avg > 0 ? " lägre" : " högre") : "lika stor") + " och elen ca " + krHel(Math.abs(el)) + (el < 0 ? " dyrare" : " billigare") + " i månaden, räknat på " + antalPass(s) + ". " : "";
    var sent = !!(bada && !ready && jfr.run.end.getTime() > klarTill(vald.run.end.getTime()) + 1000); // efter morgonen
    $("effekt-info").textContent = (skifte ? "Laddningen går över månadsskiftet. Effektavgiften ökar med ca " + krHel(skifte[0]) + " på fakturan för " + manNamn(p.manad) + " och ca " + krHel(skifte[1]) + " på den för " + manNamn(p.nasta.manad) + ". " : "") + delas + (jfr && !saknas ? "Med " + num(jfr.power) + "\u00a0kW tar laddningen ca " + duration(energy / jfr.power) + ", med " + num(s.power) + "\u00a0kW ca " + duration(energy / s.power) + ". " : "") + en + (sent ? "Med " + num(jfr.power) + "\u00a0kW blir bilen klar först " + endAt(jfr.run.end, new Date(now), today) + ". " : "") + (jfr && !sent && netto >= 1 && sida.ampere && jfr.power < s.power ? "Sänk till " + sida.ampere + "\u00a0A i laddboxens eller bilens app, om det går. " : "") +
      (topp && !c2 ? (over ? "Huset" + (varmeEffekt(s) ? ", värmen" : "") + " och bilen drar då högst ca " : "Snittet under en timme, som nätbolaget mäter, blir då högst ca ") + num(Math.min(topp, p.tak)) + "\u00a0kW" + (over ? " tillsammans" : " för huset" + (varmeEffekt(s) ? ", värmen" : "") + " och bilen") +
        (over ? ", så mycket som säkringen klarar. Laddboxen behöver då lastbalansering, och laddningen kan ta längre tid. " : ". ") : "") +
      "Avgiften tillkommer utöver laddkostnaden" + (c2 ? ", när båda bilarna laddas efter varandra" : "") + ". Pris: " + p.text + "." +
      (s.effektBolag === "nacka" ? " Nacka Energi tar också ca 28\u00a0öre mer per kWh för överföringen vardagar kl.\u00a06–22 november–mars. " + "Det är inräknat i laddkostnaden." : "") +
      (s.effektBolag === "goteborgtid" ? " Avtalet har också en effektnivå på 6, 10, 14 eller 43\u00a0kW som gäller dygnet runt, även när avgiften är 0\u00a0kr." +
        (topp && !c2 ? " Med den här laddningen behöver du " + [6, 10, 14, 43].filter(function (x) { return x >= Math.min(Math.max(topp, p.hus), p.tak) || x === 43; })[0] + "\u00a0kW." : "") +
        " Går du över nivån mer än tre gånger på ett år flyttas du till den ordinarie avgiften." : "") +
      (p.nasta && p.nasta.text !== p.text ? " Från den 1 " + ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"][Number(p.nasta.manad.slice(5)) - 1] + ": " + p.nasta.text + "." : "") +
      (p.egen ? " Det är en förenklad uppskattning: vi räknar med samma pris hela dygnet och månadens högsta timme. Har ditt nätbolag andra tider, eller räknar snittet av flera toppar, kan avgiften bli en annan." : "") + (p.alternativ ? " Beloppet gäller standardprislistan. Har du valt den alternativa prislistan, med olika pris dag och natt, stämmer det inte." : "");
    $("effekt-lank").hidden = !p.lank;
    if (p.lank) $("effekt-lank").querySelector("a").href = p.lank;
    $("effekt-hur").textContent = (p.n === 1 ? "Månadens högsta timme räknas, så det räcker att ladda så en gång. " :
        p.n ? "Snittet av månadens " + (p.n === 5 ? "fem" : "tre") + " högsta timmar räknas" + (c2 ? (p.sammaDygn ? ". " : ", från olika dygn. ") : p.sammaDygn ? ". Prislistan säger inte att de måste vara från olika dygn, så flera timmar från samma laddning räknas. " : ", " + (s.andel < 1 ? "och med din körsträcka blir det " + antalPass(s) + ". Därför räknas bara en del av höjningen. Laddar du oftare men kortare kan avgiften bli högre. " :
          "så beloppet gäller om du laddar så minst " + (p.n === 5 ? "fem" : "tre") + " dagar i månaden. ") + (s.andel < 1 ? "Ett laddpass över midnatt kan höja toppen två dygn, och då räknas båda. " : "")) : "") +
      (c2 ? "Vi räknar med att båda bilarna körs " + num(s.milPerMonth, 0) + "\u00a0mil i månaden. Det blir " + antalPass({ pass: pass[0] }).replace(" i månaden", "") + " för " + window.voltladdName(car, true) + " och " + antalPass({ pass: pass[1] }).replace(" i månaden", "") + " för " + window.voltladdName(c2, true) + ", samma dagar så långt det går. " : "") +
      "Vi räknar bara det som laddningen lägger till, jämfört med samma hus utan laddning. " +
      (s.effektHus > 0 && !husProfil(s).hojd ? "Huset räknas med den högsta effekt du angett, " : "Huset antas dra som mest ") + num(p.hus) + "\u00a0kW, och på natten kl.\u00a022–06 " + num(husLast(0, p.hus, p.natt)) + "\u00a0kW. " +
      (varmeEffekt(s) ? "Uppvärmningen ingår med " + num(varmeEffekt(s)) + "\u00a0kW dygnet runt. " : "") +
      (p.tak < Infinity ? "Huvudsäkringen på " + s.effektSakring + "\u00a0A klarar ca " + num(p.tak) + "\u00a0kW med jämn belastning, så toppen räknas aldrig högre än så. " : "") +
      (s.fri && s.fri(12) < s.power - .05 ? "Så mycket drar huset bara korta stunder, så laddtiden räknas på att det drar " + num(p.natt) + "\u00a0kW. " : "") +
      (sidor.length ? "En lägre laddeffekt föreslås bara när bilen hinner bli klar till kl.\u00a0" + (ready ? s.ready : "7") + ". " : "") +
      (p.vardag ? "Helger, röda dagar, " + (p.skar ? "skärtorsdagen, " : "") + "julafton och nyårsafton " + (p.delar.some(function (d) { return d.length < 3; }) ? "gäller bara priset för hela dygnet. " : "räknas inte. ") : "") + (p.lagenhet ? "Här betalar även lägenheter effektavgift." : "Bor du i lägenhet betalar du oftast ingen effektavgift.");
  }

  function twoSettings(s, c) {
    var o = Object.assign({}, s, { car: c.id, battery: c.kwh, kwhPerMil: c.mil });
    return sattEffekt(o, c, s.powerRaw, s.powerSel === "custom", s.powerDc);
  }
  // Båda bilarna efter varandra på samma laddbox, när det är billigast.
  // deadline: båda ska vara klara till dess. onlyNow: starta direkt, när tiden inte räcker.
  function bothRun(slots, now, a, b, deadline, onlyNow) {
    var bests = [null, null]; // billigast i vardera ordningen
    var starter = onlyNow ? [now] : [now].concat(slots.map(function (sl) { return sl.start.getTime(); }),
      deadline ? [Math.floor(senastBada(a, b)(deadline.getTime()) / 6e4) * 6e4] : []);
    var rest = (a.energy / a.s.power + b.energy / b.s.power) % 1, ofta = a.pass > b.pass ? a : b;
    if (a.s.avgift && !onlyNow) slots.forEach(function (sl) { if (sl.end.getTime() % 3.6e6 === 0) starter.push(Math.floor((sl.end.getTime() - rest * 1.8e6) / 6e4) * 6e4); });
    starter.forEach(function (t) {
      if (t < now) return;
      [[a, b], [b, a]].forEach(function (o, i) {
        var one = simulate(slots, t, o[0].energy, o[0].s), two = one && simulate(slots, one.end.getTime(), o[1].energy, o[1].s);
        if (two && deadline && two.end.getTime() > deadline.getTime() + 1000) two = null;
        var delar = two && [[one.start.getTime(), one.end.getTime(), kwTopp(o[0].s)], [two.start.getTime(), two.end.getTime(), kwTopp(o[1].s)]], en = two && a.s.avgift && simulate(slots, t, ofta.energy, Object.assign({}, ofta.s, { avgift: null, niva: null }));
        // Bilen som laddas oftare laddas ensam de andra dagarna, från samma tid.
        var avgift = en ? a.s.tva(delar, [[en.start.getTime(), en.end.getTime(), kwTopp(ofta.s)]], a.pass, b.pass) : 0;
        var niva = two && a.s.niva ? a.s.niva(delar) : 0;
        var rank = two && one.pris + two.pris + avgift / (Math.max(a.pass, b.pass) || 1) + niva;
        if (two && (!bests[i] || rank < bests[i].rank - 1e-9)) bests[i] = { rank: rank, avgift: avgift, cost: one.cost + two.cost, extra: one.extra + two.extra, start: one.start, end: two.end, first: o[0], last: o[1] };
      });
    });
    if (onlyNow) return bests[0] || bests[1];
    // Den första bilen börjar, om det inte sparar minst 10 öre att byta.
    return bests[1] && (!bests[0] || bests[1].rank < bests[0].rank - .1) ? bests[1] : bests[0];
  }
  // Schemat för båda bilarna: samma för kortet om två bilar och för effektavgiften.
  // Senaste starten för två bilar efter varandra. Den tidigaste av de två ordningarna, så att båda hinner.
  function senastBada(a, b) {
    return function (slut) {
      var ett = startFor(slut, b.energy, b.s), tva = startFor(slut, a.energy, a.s);
      ett = ett && startFor(ett, a.energy, a.s); tva = tva && startFor(tva, b.energy, b.s);
      return ett == null || tva == null ? null : Math.min(ett, tva);
    };
  }
  // Laddningar i månaden för en bil, med den körsträcka som är vald.
  function passFor(x, energy) { return energy ? (x.milPerMonth || 0) * x.kwhPerMil * useFactor(x) / lossFactor(x) / energy : 0; }
  function twoPlan(s, data, slots, now) {
    var ab = [s, twoSettings(s, findCar(car2))].map(function (x) {
      var energy = x.battery * (x.to - x.from) / 100 / lossFactor(x);
      return { s: x, energy: energy, hours: energy / x.power, pass: passFor(x, energy) };
    }), ready = readyDeadline(now, s.ready, senastBada(ab[0], ab[1])), sen = !!(ready && ready.tooLate);
    return { sen: sen, both: ab[0].energy && ab[1].energy ? bothRun(slots, now, ab[0], ab[1], ready && !sen ? ready.at : null, sen) : null };
  }
  // Med egen likström: bilen som inte kan ladda på den, eller null.
  function dcSaknas(s) {
    var c2 = findCar(car2);
    return s.powerDc && s.powerSel === "custom" && c2 && !c2.dc ? c2 : null;
  }
  function renderTwo(s, data, slots, now) {
    var c2 = findCar(car2), on = !!c2 || twoPick;
    $("two-add").hidden = on;
    $("two-card").hidden = !on;
    $("two-pick").hidden = !twoPick;
    $("two-change").hidden = !c2 || twoPick;
    $("two-remove").textContent = c2 ? "Ta bort" : "Avbryt";
    ["two-cols", "two-low", "two-both"].forEach(function (id) { $(id).hidden = !c2; });
    $("two-ai").hidden = !c2 || !(c2.bild || (findCar(s.car) || {}).bild);
    if (!c2) return;
    var utan = dcSaknas(s);
    if (utan) { // inget gemensamt schema: den andra bilen saknar snabbladdning
      $("two-cols").textContent = "";
      $("two-cols").removeAttribute("data-key");
      $("two-cols").hidden = $("two-both").hidden = $("two-ai").hidden = true;
      $("two-low").hidden = false;
      $("two-low").textContent = utanDc(utan) + " Välj växelström under Laddeffekt, eller en annan bil, så räknar vi på båda.";
      return;
    }
    var hour = s.contract === "hour", price = hour ? null : contractPrice(s, data);
    var cars = [s, twoSettings(s, c2)].map(function (x) {
      var energy = x.battery * (x.to - x.from) / 100 / lossFactor(x), best = null, cost = price == null ? null : energy * price;
      // Med fast pris eller månadspris är det bara nätavgiften som skiljer tiderna åt.
      var y = hour ? x : Object.assign({}, x, { jamnt: true });
      var klar = readyDeadline(now, s.ready, function (t) { return startFor(t, energy, y); }), nu = simulate(slots, now, energy, y);
      best = klar && klar.tooLate ? nu : cheapestRun(slots, y, now, energy, nu, klar ? klar.at : null, false);
      if (hour) cost = best && best.cost; else if (cost != null && best) cost += best.extra;
      var c = findCar(x.car);
      return { s: x, car: c, name: carLabel(x.car), energy: energy, hours: best ? (best.end - best.start) / 3.6e6 : energy / x.power, pass: passFor(x, energy), cost: cost,
        mil: cost == null || (x.car === "custom") ? null : milCost(cost / energy, x), range: c ? x.battery / (x.kwhPerMil * useFactor(x)) : null };
    });
    var a = cars[0], b = cars[1];
    var rows = function (x) {
      return [[x.cost == null ? "–" : kr(x.cost), s.from + "–" + s.to + "\u00a0%"], [x.mil == null ? "–" : kr2(x.mil), "per mil"],
        [duration(x.hours), "laddtid"], [x.range == null ? "–" : num(x.range, 0) + "\u00a0mil", "räckvidd"]];
    };
    var short = function (x) { return x.name.replace(/ \(\d{4}[^)]*\)$/, ""); }; // utan årtalen i löpande text
    var low = "", total = "–", when = "", how = "";
    if (a.mil != null && b.mil != null) {
      // Skillnaden mellan beloppen som visas, så att den stämmer när man räknar efter.
      var d = Math.round(b.mil * 100) - Math.round(a.mil * 100);
      low = !d ? "Bilarna kostar lika mycket per mil." : short(d < 0 ? b : a) + " är billigast, " + kr2(Math.abs(d) / 100) + " mindre per mil.";
    }
    var ready = readyDeadline(now, s.ready, senastBada(a, b)), sen = !!(ready && ready.tooLate), varning = "";
    if (sen) {
      varning = "Båda hinner inte bli klara till " + readyDay(ready.at, data.today) + " kl. " + s.ready + ". ";
      var kvar = (ready.at.getTime() - now) / 3.6e6 - a.hours, niva = Math.floor(s.from + kvar * b.s.power * lossFactor(b.s) / b.s.battery * 100);
      if (kvar > 0 && niva > s.from) varning += "Laddas " + short(a) + " först hinner " + (a.car === b.car ? "den andra" : short(b)) + " till ca " + niva + "\u00a0%. ";
    }
    if (hour) {
      var both = a.energy && b.energy ? bothRun(slots, now, a, b, ready && !sen ? ready.at : null, sen) : null;
      if (both) {
        var end = endAt(both.end, both.start, data.today);
        total = kr(both.cost);
        when = sen ? "Startar du nu är båda klara " + end : both.start.getTime() <= now + 1000 ? "Billigast nu, klart " + end :
          "Billigast " + dayWord(both.start, data.today) + " kl. " + hm(both.start) + (end.indexOf("kl. ") === 0 ? "–" + end.slice(4) : "\u00a0– " + end);
        how = a.car === b.car ? "" : short(both.first) + " först, sedan " + short(both.last) + ". ";
        if (ready && !sen) how += "Klart till kl. " + s.ready + " om du byter bil direkt. ";
        if (!data.hasTomorrow) how += "Nattens priser kommer " + (hourOf(new Date(now)) < 13 ? "runt kl.\u00a013" : "snart") + ". ";
      } else how = "Elpriserna räcker inte för att räkna på båda." + (data.hasTomorrow ? " " : " Morgondagens priser kommer vanligtvis runt kl.\u00a013. ");
    } else if (a.cost != null) {
      var plan = twoPlan(Object.assign({}, s, { jamnt: true }), data, slots, now).both;
      total = kr(plan ? (a.energy + b.energy) * price + plan.extra : a.cost + b.cost);
      how = !plan ? "Tar minst " + duration(a.hours + b.hours) + ". " :
        (a.car === b.car ? "" : short(plan.first.s.car === a.s.car ? a : b) + " först, sedan " + short(plan.last.s.car === a.s.car ? a : b) + ". ") + "Tar ca " + duration((plan.end - plan.start) / 3.6e6) + " och är klart " + endAt(plan.end, plan.start, data.today) +
        (plan.start.getTime() <= now + 1000 ? " om du börjar nu. " : " om du börjar " + dayWord(plan.start, data.today) + " kl. " + hm(plan.start) + ". ");
    }
    how = varning + how + "Båda räknas med samma inställningar.";
    // Bygg bara om när något har ändrats.
    var bild = function (x) { return x.car && (x === a ? carLook(x.car) : car2Ar ? window.voltladdLook(x.car, car2Ar) : x.car).bild; }; // utseendet för året man sökte på
    var key = JSON.stringify([a.name, b.name, bild(a), bild(b), rows(a), rows(b), low, total, when, how]);
    if ($("two-cols").getAttribute("data-key") === key) return;
    $("two-cols").setAttribute("data-key", key);
    $("two-cols").textContent = "";
    cars.forEach(function (x) {
      var col = document.createElement("div"), h = document.createElement("h3"), pic = document.createElement(x.car && x.car.bild ? "img" : "span");
      col.className = "two-col";
      pic.className = "two-img";
      if (x.car && x.car.bild) { pic.alt = ""; pic.width = 600; pic.height = 250; pic.src = "bilder/" + bild(x) + ".webp"; }
      h.textContent = x.name;
      col.append(pic, h);
      rows(x).forEach(function (r, i) {
        var p = document.createElement("p"), l = document.createElement("small");
        if (!i) p.className = "two-cost";
        l.textContent = r[1];
        p.append(r[0], l);
        col.append(p);
      });
      $("two-cols").append(col);
    });
    $("two-low").textContent = low;
    $("two-low").hidden = !low;
    $("two-sum").textContent = total;
    $("two-time").textContent = when;
    $("two-time").hidden = !when;
    $("two-basis").textContent = how;
  }
  function initTwo() {
    var sel = $("car2"), ready = false;
    function pick() {
      if (!ready) {
        ready = true;
        sel.add(new Option("", ""));
        CARS.forEach(function (c) { sel.add(new Option(window.voltladdName(c), c.id)); });
        window.voltladdCarSearch("car2");
      }
      twoPick = true;
      sel.value = "";
      $("car2-search").value = "";
      render();
      $("car2-search").focus();
    }
    function done() {
      twoPick = false;
      render();
      if ($("two-card").hidden) $("two-add").focus({ preventScroll: true }); else $("two-title").focus({ preventScroll: true });
    }
    $("two-add").addEventListener("click", pick);
    $("two-change").addEventListener("click", pick);
    sel.addEventListener("change", function () { if (findCar(sel.value)) { car2 = sel.value; car2Ar = +sel.getAttribute("data-ar") || 0; done(); } });
    $("two-remove").addEventListener("click", function () { car2 = ""; done(); });
  }

  // Året man sökte på eller valde på bilens sida: bilen visas som den såg ut då.
  var carYear = null;
  function setYear(y) { carYear = y >= 2011 && y <= 2099 ? { car: $("car").value, year: +y } : null; }
  function carLook(c) { return c && carYear && carYear.car === c.id ? window.voltladdLook(c, carYear.year) : c; }

  // Visar bilens bild (bild i cars.js) i en <img>, eller döljer den om bilen saknar bild.
  function setCarImg(img, c) {
    var src = c && c.bild ? "bilder/" + c.bild + ".webp" : "";
    img.hidden = !src;
    if (!src || img.getAttribute("src") === src) return;
    img.onerror = function () { img.hidden = true; };
    img.src = src;
  }

  // Startsidan: den valda bilen stort under rubriken när inställningarna är ihopfällda.
  function renderHero() {
    renderCarFacts();
    var a = $("hero-car");
    if (!a) return;
    var c = findCar($("car").value);
    var on = !!(c && c.bild) && form.classList.contains("collapsed");
    a.hidden = !on;
    a.closest(".intro").classList.toggle("intro-car", on);
    if (!on) return;
    setCarImg($("hero-car-img"), carLook(c));
    a.href = "ladda-" + c.id + (carLook(c) !== c ? "#" + carYear.year : "");
    a.querySelector(".ai-note").textContent = aiText(carLook(c));
    $("hero-car-name").textContent = window.voltladdName(c, true);
    $("hero-car-years").textContent = extraText(c);
  }

  // Ingen bil vald än: visa en bilkontur. När en bil är vald visas dess bild, om det finns en.
  function aiText(c) { return "AI-genererad illustration" + (c && c.bildAr ? ". Visar " + c.bildAr + "." : ""); }
  function renderPhoto() {
    var fig = $("car-photo");
    if (!fig) return;
    var id = $("car").value, c = findCar(id);
    fig.hidden = !!(id && !(c && c.bild));
    if (fig.hidden) return;
    fig.querySelector(".car-outline").toggleAttribute("hidden", !!id);
    setCarImg($("car-photo-img"), carLook(c));
    $("car-photo-ai").hidden = !(c && c.bild);
    $("car-photo-ai").textContent = aiText(carLook(c));
  }

  // Startsidan: den valda bilens logga, batteri, förbrukning och räckvidd – samma siffror som på bilens sida.
  // Ligger under bilbilden överst och visas, som den, när inställningarna är hopfällda.
  // Döljs för "Annan bil", där bara batteriet är känt.
  // Stor siffra med enheten liten under: "ca 65" + "kWh".
  function setUnit(el, value, unit) {
    var i = document.createElement("i");
    i.textContent = unit;
    el.textContent = value + " ";
    el.append(i);
  }
  // Svaret stort överst i en ruta, förklaringen under.
  function bigLine() {
    var b = document.createElement("span");
    b.className = "summary-big";
    b.append.apply(b, arguments);
    return b;
  }
  function leadLine() {
    var l = bigLine.apply(null, arguments);
    l.className = "summary-lead";
    return l;
  }
  function renderCarFacts() {
    var box = $("car-facts");
    if (!box) return;
    var c = findCar($("car").value);
    box.hidden = !c || !form.classList.contains("collapsed");
    if (!c || box.getAttribute("data-id") === c.id) return;
    box.setAttribute("data-id", c.id);
    $("car-facts-name").textContent = window.voltladdName(c, true);
    $("car-facts-years").textContent = extraText(c);
    setUnit($("car-facts-kwh"), num(c.kwh), "kWh");
    $("car-facts-name").href = "ladda-" + c.id;
  }
  // Förbrukning och räckvidd i faktarutorna (startsidan och bilsidorna) följer vinterläget.
  // Batteriet är detsamma: kylan räknas som högre förbrukning, som i resten av kalkylatorn.
  function mil12(v) { return v.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 2 }); }
  function renderCarUse(s) {
    var c = findCar(s.car), w = winterOf(s);
    if (!c || !$("car-facts-mil")) return;
    var range = num(c.kwh / c.mil, 0);
    setUnit($("car-facts-mil"), mil12(c.mil * useFactor(s)), "kWh/mil");
    $("car-facts-mil-note").textContent = "Cirkavärden " + (w ? (w.temp == null ? "i " : "vid ") + w.text + "." : "vid blandad körning.");
    setUnit($("car-facts-range"), num(c.kwh / (c.mil * useFactor(s)), 0), "mil");
    // Räckvidden gäller fullt batteri. Texten under visar hur långt man kommer på den valda laddnivån.
    // Och hur långt man kör mellan två laddningar, från den övre nivån ner till den undre.
    var soc = $("car-facts-range-soc"), part = s.to > 0 && s.to < 100, pass = s.from > 0 && s.to > s.from;
    var milAv = function (v) { return num(c.kwh * v / 100 / (c.mil * useFactor(s)), 0) + "\u00a0mil "; }, pc = function (v) { return num(v, 0) + "\u00a0%"; };
    soc.hidden = !part && !pass;
    soc.textContent = (part ? milAv(s.to) + "vid\u00a0" + pc(s.to) : "") + (part && pass ? ", " : "") +
      (pass ? milAv(s.to - s.from) + "från\u00a0" + pc(s.to) + " till\u00a0" + pc(s.from) : "") + ".";
    $("car-facts-range-note").textContent = w ? range + " mil utan vinter" : "Kortare vintertid";
  }

  // bilVer: bilen vars andra version (acAlt) är vald. Den väljs genom att skriva versionens effekt under Egen, och gäller sedan
  // även med en lägre egen effekt, tills en vanlig laddbox eller en annan bil väljs.
  var bilVer = "";
  function version(car, own) {
    return own && car && car.acAlt && bilVer === car.id ? Object.assign({}, car, { ac: car.acAlt, fas: car.acAlt > 7.4 ? 0 : 1, enfas: 0, acAlt: 0 }) : car;
  }
  // Laddeffekt med hänsyn till bilen. Laddboxens val: 2,3/3,7/7,4 kW är 1-fas,
  // 11 och 22 kW är 3-fas (16 resp. 32 A). En 1-fasbil får bara en fas av dem.
  // En 2-fasbil (fas: 2, t.ex. e-up!) får halva sin effekt från en 1-fasbox, om inte enfas anger mer.
  // own: "Egen effekt" med precis den effekt som en annan version av bilen har (acAlt) räknas med den versionen.
  function carPower(box, car, own) {
    car = version(car, own);
    if (!car || !car.ac) return box;
    if (own && car.acAlt && Math.abs(box - car.acAlt) < 0.05) return box;
    if (car.fas === 1) {
      var perPhase = box === 11 ? 3.7 : box === 22 ? 7.4 : box;
      return Math.min(perPhase, car.ac);
    }
    if (car.fas === 2 && box <= 7.4 && !own) return Math.min(box, car.enfas || car.ac / 2);
    return Math.min(box, car.ac);
  }

  // Byt mellan bilens två laddare, med samma laddbox. på: versionen med acAlt.
  var laddareFore = null; // laddeffekten som var vald innan, så att den går att välja igen
  function bytLaddare(on) {
    var car = findCar($("car").value), s = readSettings();
    if (on) {
      laddareFore = { car: car.id, power: $("power").value, egen: $("power-custom").value };
      $("power").value = "custom";
      $("power-custom").value = altPower(s.powerRaw, car);
      $("power-dc").checked = false;
      bilVer = car.id;
    } else {
      bilVer = "";
      var fore = laddareFore && laddareFore.car === car.id ? laddareFore : { power: car.acAlt > 11 ? "22" : "11" };
      if (fore.power === "custom") $("power-custom").value = fore.egen;
      $("power").value = fore.power;
    }
    effektVal = effektFore = null;
    render();
  }
  function laddarKnapp(on, text, hem) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "link-btn"; b.textContent = text;
    b.addEventListener("click", function () {
      bytLaddare(on);
      var ny = $(hem).querySelector("button");
      if (ny) ny.focus({ preventScroll: true });
    });
    return b;
  }
  // Effekten som en annan version av bilen (acAlt i cars.js) får av samma laddbox. Över 7,4 kW är trefas.
  function altPower(box, car) {
    if (car.acAlt > 7.4) return box <= 7.4 ? 0 : Math.min(box, car.acAlt);
    return Math.min(box === 11 ? 3.7 : box === 22 ? 7.4 : box, car.acAlt);
  }

  // Snitteffekt från laddaren vid snabbladdning 10–80 %, räknad från bilens laddtid (dc i cars.js).
  // Toppeffekten hålls bara en stund, så laddarens märkeffekt ger för korta tider. null för "Annan bil".
  function dcAverage(car, loss) {
    return car && car.dc ? car.kwh * 0.7 / (car.dc / 60) / loss : null;
  }

  // null när fältet är tomt eller talet ligger utanför fältets gränser. Då räknas det aldrig med, se visaFel.
  function numOrNull(id) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    return isFinite(v) && !utanfor(id) ? v : null;
  }
  function utanfor(id) {
    var el = $(id), v = parseFloat(String(el.value).replace(",", "."));
    return isFinite(v) && (v < +el.min || v > +el.max);
  }
  // Ett tal utanför gränserna står kvar i fältet, med en rad om vad som gäller och vad vi räknar med så länge.
  function visaFel(s) {
    var tal = function (x) { return Number(x).toLocaleString("sv-SE"); };
    [["fees", "Så länge räknar vi med " + num(s.fees, 1) + "\u00a0öre."], ["contract-fixed", ""], ["effekt-egen", ""],
      ["effekt-hus", "Så länge räknar vi med " + num(husProfil(s).hus) + "\u00a0kW."], ["varme-kw", "Så länge räknar vi med ca " + num(varmeEffekt(s)) + "\u00a0kW."]].forEach(function (f) {
      var el = $(f[0]), id = f[0] + "-fel", rad = $(id), hint = f[0] + "-hint", v = parseFloat(String(el.value).replace(",", "."));
      // Medan besökaren skriver kan talet vara på väg uppåt, som 0 före 0,8.
      var fel = utanfor(f[0]) && !(document.activeElement === el && v >= 0 && v < +el.min);
      if (fel && !rad) {
        rad = document.createElement("small");
        rad.className = "falt-fel"; rad.id = id;
        rad.setAttribute("role", "status");
        el.closest(".input-unit").insertAdjacentElement("afterend", rad);
      }
      if (fel) {
        var text = "Fyll i ett tal mellan " + tal(el.min) + " och " + tal(el.max) + ". " + f[1];
        if (rad.textContent !== text) rad.textContent = text;
        el.setAttribute("aria-invalid", "true");
        el.setAttribute("aria-describedby", id + ($(hint) ? " " + hint : ""));
      } else if (rad) {
        rad.remove();
        el.removeAttribute("aria-invalid");
        if ($(hint)) el.setAttribute("aria-describedby", hint); else el.removeAttribute("aria-describedby");
      }
    });
  }

  // Effekten bilen laddar med: box är laddboxens effekt, own och dc valen "Egen effekt" och "likström".
  function powerOf(car, box, own, dc, loss) {
    return own && dc && car && car.dc ? Math.min(box, dcAverage(car, loss)) : carPower(box, car, own);
  }
  // Så många faser laddningen använder. "Egen effekt" är trefas, utom de effekter som en 1-fasbox ger. En tvåfasbil tar då två.
  function faser(box, car, own) {
    car = version(car, own);
    if (own && car && car.acAlt && Math.abs(box - car.acAlt) < 0.05) return car.acAlt > 7.4 ? 3 : 1;
    if (own && car && car.fas === 2) return 2;
    if (box === 2.3 || box === 3.7 || box === 7.4 && !own || car && car.fas === 1) return 1;
    return car && car.fas === 2 ? (box <= 7.4 ? 1 : 2) : 3;
  }
  // Temperaturen som uppvärmningen räknas på: vald eller hämtad under Temperatur, annars ungefär årssnittet i södra Sverige.
  function varmeTemp(s) {
    var w = winterOf(s);
    return !w ? 7 : w.temp != null ? w.temp : { cold: -10, harsh: -20 }[s.winterLevel] || 0;
  }
  // Elen som uppvärmningen drar i snitt, i kW: det egna värdet eller en grov uppskattning i halva kW. Huset antas tappa
  // 0,2 kW per grad under 17 °C (ca 20 000 kWh om året). Värmefaktorer: bergvärme 3,3 året om (Energimyndighetens test
  // 2012: 2,8–4,9), luftvärmepumpar ca 3 vid 0 °C och 2 vid −15 °C. En luft-luftvärmepump antas klara 60 % av värmen och
  // elementen resten. En frånluftsvärmepump ger högst ca 1,9 kW värme med faktor 2,7
  // (NIBE F370 vid 150 m³ frånluft i timmen, nyare med inverter mer) och elpatronen resten.
  function varmeEffekt(s) {
    var t = varmeTemp(s), behov = .2 * Math.max(0, 17 - t), luft = Math.max(1.8, Math.min(4.5, 3 + .07 * t)), fran = Math.min(behov, 1.9);
    var kw = { pump: behov / luft, berg: behov / 3.3, luft: .6 * behov / luft + .4 * behov, franluft: fran / 2.7 + behov - fran, panna: behov }[s.varme];
    return kw == null ? 0 : s.varmeKw > 0 ? s.varmeKw : Math.round(kw * 2) / 2;
  }
  // Det bilen får när huset, med nattens last och uppvärmningen jämnt på tre faser, delar huvudsäkringen med den.
  // Minst 1 A per fas, så att laddtiden går att räkna ut även när nästan inget blir över.
  // Säkringen gäller även utan effektavgift.
  function sakradEffekt(s, power, box, car, own) {
    var a = s.effektSakring;
    return a > 0 ? Math.min(power, faser(box, car, own) * Math.max(.23, a * .23 - husProfil(s).natt / 3)) : power;
  }
  // Bilens del av månadens högsta timme kl. h, för effektavgiften: när huset drar som mest sänker lastbalanseringen bilen.
  // Laddtiden räknas inte på den utan på s.power. Ett tal när den är densamma dygnet runt.
  function kwTopp(s) {
    if (!s.fri || s.fri(12) >= s.power - .01) return s.power;
    var kw = function (h) { return Math.min(s.power, s.fri(h)); };
    kw.full = s.power; // effekten utan sänkning, se bilensTimme
    return kw;
  }
  // Bilens kWh under en timme. del: så stor del av timmen som den laddar utan sänkning. plats: från det att den börjar till timmens slut.
  // Sänker lastbalanseringen effekten fortsätter laddningen längre in i timmen, och resten (rest) tas igen timmen efter.
  function bilensTimme(kw, h, full, del, plats, rest) {
    if (typeof kw !== "function") return { kwh: del * full, rest: 0 };
    var hogst = kw(h) * plats;
    return { kwh: Math.min(hogst, del * full + rest), rest: Math.max(0, del * full - hogst) };
  }
  function kwFor(s) { var kw = kwTopp(s); return typeof kw === "function" ? kw : null; }
  // Senaste starten för att bli klar till slut.
  function startFor(slut, energy, s) { return slut - energy / s.power * 3.6e6; }
  // power är det som räknas, utanSakring det som bilen och laddboxen klarar. En likströmsbox hemma tar sin el på tre faser.
  function sattEffekt(s, car, box, own, dc) {
    var lik = own && dc && !(car && !car.dc);
    s.utanSakring = powerOf(car, box, own, dc, lossFactor(s));
    s.power = sakradEffekt(s, s.utanSakring, box, lik ? null : car, own);
    var a = s.effektSakring, f = faser(box, lik ? null : car, own), profil = a > 0 && husProfil(s);
    s.fri = profil ? function (h) { return f * Math.max(0, a * .23 - husLast(h, profil.hus, profil.natt) / 3); } : null;
    s.fullt = !!profil && s.fri(0) < .05; // huset tar hela säkringen även på natten
    return s;
  }
  // Huvudsäkringen i ampere, null när den inte är vald.
  function valdSakring() {
    return Number($("effekt-sakring").value) || null;
  }
  // Högsta egna laddeffekten i kW som säkringen klarar: alla faser bilen använder, eller tre med likström.
  function hogstEgen(car, raw, dc) {
    car = version(car, true);
    var a = valdSakring(), f = !dc && car ? car.acAlt && car.acAlt <= 7.4 && Math.abs(raw - car.acAlt) < .05 ? 1 : car.fas || 3 : 3;
    return a ? Math.round(a * f * 2.3) / 10 : 400;
  }
  // En laddbox på 7,4 eller 22 kW behöver 32 A. Räcker inte säkringen byts valet till 16 A på lika många faser.
  function hallEffekt() {
    var a = valdSakring(), v = $("power").value;
    if (a && a < 32 && (v === "7.4" || v === "22")) $("power").value = v === "22" ? "11" : "3.7";
  }

  var car2 = "", car2Ar = 0; // den andra bilen, och året man sökte på
  function readSettings() {
    var carVal = $("car").value || "";
    var carObj = findCar(carVal);
    var battery = carVal === "custom"
      ? Math.max(0, parseFloat(String($("battery").value).replace(",", ".")) || 0)
      : carObj ? carObj.kwh : 0;
    hallEffekt();
    var powerSel = $("power").value;
    var customPower = powerSel === "custom";
    var dc = customPower && $("power-dc").checked && !(carObj && !carObj.dc); // bilar utan dc kan bara ladda med växelström
    var egenTal = parseFloat(String($("power-custom").value).replace(",", ".")), egenKw = egenTal || 11;
    if (!customPower || bilVer !== carVal) bilVer = "";
    if (customPower && carObj && carObj.acAlt && Math.abs(egenTal - carObj.acAlt) < .05) bilVer = carVal;
    var egenMax = hogstEgen(carObj, egenKw, dc);
    // Ett för högt tal räknas ner direkt och skrivs om i fältet när besökaren har skrivit klart.
    if (customPower && egenKw > egenMax && document.activeElement !== $("power-custom")) $("power-custom").value = egenMax;
    fyllAvgift();
    var powerRaw = customPower ? Math.min(egenMax, Math.max(0.5, egenKw)) : Number(powerSel);
    return sattEffekt({
      area: (form.querySelector('input[name="area"]:checked') || {}).value || "",
      car: carVal,
      carYear: carYear && carYear.car === carVal ? carYear.year : null,
      car2: car2, // den andra bilen i jämförelsen, inget fält i formuläret
      battery: battery,
      customBattery: $("battery").value,
      from: Number($("from").value),
      to: Number($("to").value),
      powerSel: powerSel,
      powerCustom: $("power-custom").value,
      powerDc: $("power-dc").checked,
      powerVer: bilVer,
      dcActive: dc,
      powerRaw: powerRaw,
      contract: (form.querySelector('input[name="contract"]:checked') || {}).value || "hour",
      contractFixed: numOrNull("contract-fixed"), // null = tomt fält; 0 är ett giltigt pris
      contractFixedRaw: $("contract-fixed").value,
      // Tomt fält: räkna med ett ungefärligt snitt (FEES_GUESS) tills besökaren fyller i sitt eget.
      // Ett ogiltigt tal: räkna med nätbolagets belopp eller förvalet, och säg det under fältet.
      fees: utanfor("fees") ? (valdNatAvgift() || { summa: Number($("fees").defaultValue) }).summa :
        String($("fees").value).trim() === "" ? Number($("fees").defaultValue) : parseFloat(String($("fees").value).replace(",", ".")) || 0,
      feesFel: utanfor("fees"),
      feesGuess: String($("fees").value).trim() === "",
      feesRaw: $("fees").value,
      feesEgen: feesEgen && !utanfor("fees") ? 2 : false, // true från den första versionen kan vara en inskriven 80, se restoreSettings
      ready: $("ready") && /^\d\d:\d\d/.test($("ready").value) ? $("ready").value.slice(0, 5) : "",
      feesV: 2,
      vat: true, // momsvalet är borttaget: privatpersoner betalar alltid moms
      losses: $("losses").checked,
      winter: $("winter").checked,
      winterLevel: winterLevel(),
      winterTime: winterTemp == null ? 0 : winterTime, // när temperaturen hämtades
      omrLast: omrLast,
      effekt: !!$("effekt-bolag").value, // valt nätbolag: räkna med dess avgifter
      effektBolag: $("effekt-bolag").value,
      effektEgen: numOrNull("effekt-egen"),
      effektEgenRaw: $("effekt-egen").value,
      effektSakring: Number($("effekt-sakring").value) || null, // A, null = vet inte
      effektHus: Math.min(50, numOrNull("effekt-hus") || 0) || null, // kW, null = 5 kW
      varme: $("varme").value, // "" (inte vald) eller en av VARME
      varmeKw: Math.min(30, numOrNull("varme-kw") || 0) || null, // kW, null = uppskattas från temperaturen
      milPerMonth: Math.max(0, parseFloat(String($("cmp-mil").value).replace(",", ".")) || 0),
      kwhPerMil: carObj ? carObj.mil : DEFAULT_KWH_PER_MIL,
      petrol: numOrNull("pm-petrol"),
      petrolRaw: $("pm-petrol").value,
      lpm: Math.max(0, parseFloat(String($("pm-lpm").value).replace(",", ".")) || 0),
      lpmRaw: $("pm-lpm").value,
      diesel: numOrNull("pm-diesel"),
      dieselRaw: $("pm-diesel").value,
      dpm: Math.max(0, parseFloat(String($("pm-dpm").value).replace(",", ".")) || 0),
      dpmRaw: $("pm-dpm").value,
      fuelV: 2 // sparat efter att standardpriserna ändrades 2026-12-23: 18 och 22 är då egna val
      // Bilen kan begränsa effekten (ombordladdare och 1-fas, eller laddkurvan vid likström), och huvudsäkringen också.
    }, carObj, powerRaw, customPower, dc);
  }

  // Skiljer sig något val från det en ny besökare ser? Annars finns inget att återställa.
  // (Momsvalet för elområdesrutorna och hjälpfälten räknas inte; elområdessidorna har sitt område.)
  function settingsChanged() {
    var pa = document.querySelector("[data-area]");
    var area = form.querySelector('input[name="area"]:checked');
    if ((area ? area.value : "") !== (pa ? pa.getAttribute("data-area") : "")) return true;
    if ($("car").value !== "" || car2) return true;
    return Array.prototype.some.call(form.querySelectorAll("input, select"), function (el) {
      if (!el.name || el.name === "area" || el.id === "car" || el.id === "area-vat" || el.id === "car-search" ||
          el.name === "power-pick") return false;
      if (el.type === "radio" || el.type === "checkbox") return el.checked !== el.defaultChecked;
      if (el.tagName === "SELECT") {
        var def = Array.prototype.filter.call(el.options, function (o) { return o.defaultSelected; })[0] || el.options[0];
        return !!def && el.value !== def.value;
      }
      return el.value !== el.defaultValue;
    });
  }

  // En delad beräkning sparas inte förrän besökaren själv ändrar något: de egna valen finns kvar till nästa besök.
  var sharedView = false;
  // Laddmålet från en bilsida gäller bara det besöket: de egna nivåerna finns kvar tills man själv ändrar.
  var lanadeNivaer = null;
  var lanatOmr = false; // elområdet från Elpris imorgon (./#omr=SE4) gäller också bara det besöket
  function saveSettings(s) {
    if (sharedView) return;
    if (!String($("cmp-mil").value).trim()) s = Object.assign({}, s, { milPerMonth: null }); // tomt fält är inte noll mil
    if (lanadeNivaer) s = Object.assign({}, s, { from: Number(lanadeNivaer[0]), to: Number(lanadeNivaer[1]) });
    try {
      // Elområdessidorna (elpris-se1 m.fl.) ändrar inte det sparade elområdet.
      if (lanatOmr || document.querySelector("[data-area]")) {
        var old = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
        s = Object.assign({}, s);
        if (old.area) s.area = old.area; else delete s.area;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch (e) { /* privat läge */ }
  }

  // "Ladda till" ligger alltid minst ett steg över "Batteri nu". Drar man "Ladda till" för lågt stannar
  // den där. Drar man "Batteri nu" för högt följer "Ladda till" med, och går tillbaka om man ångrar
  // sig innan man släpper (toBefore).
  var SOC_STEP = 5, toBefore = null;
  function keepSocOrder(moved) {
    var from = $("from"), to = $("to");
    if (Number(from.value) > 100 - SOC_STEP) from.value = 100 - SOC_STEP;
    if (moved === from) {
      if (toBefore === null) toBefore = Number(to.value);
      to.value = Math.max(toBefore, Number(from.value) + SOC_STEP);
    } else if (Number(to.value) < Number(from.value) + SOC_STEP) to.value = Number(from.value) + SOC_STEP;
  }

  function restoreSettings() {
    var s;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); } catch (e) { s = null; }
    if (!s) return;
    var radio = form.querySelector('input[name="area"][value="' + s.area + '"]');
    if (radio) radio.checked = true;
    omrLast = "";
    if (/^SE[1-4]$/.test(s.omrLast || "")) {
      omrLast = s.omrLast;
      form.querySelector('input[name="area"][value="' + omrLast + '"]').checked = true; // en elområdessida kan ha sparat ett annat
    }
    if (s.car === "custom" || findCar(s.car)) $("car").value = s.car;
    if (findCar(s.car2)) car2 = s.car2;
    if (s.customBattery) $("battery").value = s.customBattery;
    setYear(s.carYear);
    if (s.from != null) $("from").value = s.from;
    if (s.to != null) $("to").value = s.to;
    keepSocOrder(null);
    if (s.powerCustom) $("power-custom").value = s.powerCustom;
    if (typeof s.powerDc === "boolean") $("power-dc").checked = s.powerDc;
    bilVer = findCar(s.powerVer) ? s.powerVer : "";
    var pw = s.powerSel || (s.powerRaw != null ? s.powerRaw : s.power);
    if ($("power").querySelector('option[value="' + pw + '"]')) $("power").value = String(pw);
    // Förr var påslaget 0 som standard; nu 80 öre. Sparat 0 från den tiden byts ut.
    // Ett tomt sparat fält betyder standardvärdet, som nu står ifyllt.
    if (typeof s.feesRaw === "string") { if (s.feesRaw.trim() !== "") $("fees").value = s.feesRaw; }
    else if (s.fees != null && !(s.fees === 0 && !s.feesV)) $("fees").value = s.fees;
    feesEgen = s.feesEgen === 2 || s.feesEgen !== false && !arStdAvgift($("fees").value);
    fyllAvgift();
    if (typeof s.losses === "boolean") $("losses").checked = s.losses;
    if (typeof s.winter === "boolean") $("winter").checked = s.winter;
    form.querySelectorAll('input[name="winter-level"]').forEach(function (i) { if (i.value === s.winterLevel) i.checked = true; });
    setWinterTemp(s.winterLevel, s.winterTime);
    // Sparat innan reglaget togs bort: var effektavgiften avslagen är inget nätbolag valt.
    if (s.effekt === true && (s.effektBolag === "annat" || EFFEKT[s.effektBolag] || EFFEKT_INGEN[s.effektBolag])) $("effekt-bolag").value = s.effektBolag;
    if (s.effektEgenRaw) $("effekt-egen").value = s.effektEgenRaw;
    if (SAKRINGAR.indexOf(s.effektSakring) >= 0) $("effekt-sakring").value = s.effektSakring;
    if (s.effektHus > 0) $("effekt-hus").value = s.effektHus;
    if (VARME.hasOwnProperty(s.varme)) $("varme").value = s.varme;
    if (s.varmeKw > 0) $("varme-kw").value = s.varmeKw;
    var ct = form.querySelector('input[name="contract"][value="' + s.contract + '"]');
    if (ct) ct.checked = true;
    if (s.contractFixedRaw) $("contract-fixed").value = s.contractFixedRaw;
    if (s.ready && $("ready") && /^\d\d:\d\d$/.test(s.ready)) $("ready").value = s.ready;
    if (s.milPerMonth >= 0 && s.milPerMonth !== null) $("cmp-mil").value = s.milPerMonth;
    // 17, 18 (bensin) och 22 (diesel) var standard före 2026-12-23.
    if (s.petrolRaw && (s.fuelV || (s.petrolRaw !== "17" && s.petrolRaw !== "18"))) $("pm-petrol").value = s.petrolRaw;
    if (s.lpmRaw && (s.fuelV || s.lpmRaw !== "0.6")) $("pm-lpm").value = s.lpmRaw; // 0,6 var standard före 2026-12-20
    if (s.dieselRaw && (s.fuelV || s.dieselRaw !== "22")) $("pm-diesel").value = s.dieselRaw;
    if (s.dpmRaw) $("pm-dpm").value = s.dpmRaw;
  }

  // ---------- Beräkning ----------

  // Månadspris: snittet av dygnens spotpris hittills den här månaden (data/elpris.json, öre/kWh exkl. moms,
  // uppdateras dagligen). Dagens dygn tas från de inlästa priserna om filen inte har det än.
  var monthFile = null, monthLoading = false;
  var redraw = function () { render(); }; // på bilsidorna ritas i stället rutan med dagens kostnad (bilPris)
  function loadMonthFile() {
    if (monthFile || monthLoading) return;
    monthLoading = true;
    fetch("data/elpris.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { monthFile = d || { failed: true }; redraw(); })
      .catch(function () { monthFile = { failed: true }; redraw(); });
  }
  function monthAvgSpot(area, data) {
    if (!monthFile || !data) return null;
    var month = data.today.slice(0, 7), vals = [], haveToday = false;
    var arr = monthFile[area];
    if (arr && monthFile.start) {
      var d0 = Date.UTC(+monthFile.start.slice(0, 4), +monthFile.start.slice(5, 7) - 1, +monthFile.start.slice(8, 10));
      var first = Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1, 1);
      var tday = Date.UTC(+data.today.slice(0, 4), +data.today.slice(5, 7) - 1, +data.today.slice(8, 10));
      for (var t = first; t <= tday; t += 864e5) {
        var v = arr[Math.round((t - d0) / 864e5)];
        if (typeof v === "number") { vals.push(v / 100); if (t === tday) haveToday = true; }
      }
    }
    if (!haveToday) {
      var today = data.slots.filter(function (sl) { return sl.key.slice(0, 10) === data.today; });
      if (today.length) vals.push(today.reduce(function (a, sl) { return a + sl.spot; }, 0) / today.length);
    }
    return vals.length ? { spot: vals.reduce(function (a, b) { return a + b; }, 0) / vals.length, days: vals.length } : null;
  }
  // Pris per kWh (kr) för månads- och fastprisavtal, inkl. nätavgift m.m. null om det inte går att räkna ännu.
  function contractPrice(s, data) {
    if (s.contract === "fixed") return s.contractFixed != null ? s.contractFixed / 100 + s.fees / 100 : null;
    var m = monthAvgSpot(s.area, data);
    return m ? effectivePrice(m.spot, s) : null;
  }
  // Snittet av dygnens spotpris de senaste 365 dagarna till och med idag (kr/kWh exkl. moms), för årsbeloppen.
  function yearAvgSpot(area, data) {
    var arr = monthFile && monthFile[area];
    if (!arr || !monthFile.start || !data) return null;
    var day = function (iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5; };
    var end = day(data.today) - day(monthFile.start) + 1;
    var vals = arr.slice(Math.max(0, end - 365), end).filter(function (v) { return typeof v === "number"; });
    return vals.length > 300 ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length / 100 : null;
  }
  // De senaste 30 dygnens priser (per kvart) till och med idag – samma period som på historiksidan – för jämförelsen av elavtal. Hämtas en gång per elområde och dag.
  var last30 = {};
  function loadLast30(area, today) {
    var key = area + today;
    if (last30[key]) return last30[key].days;
    last30[key] = { days: null };
    var dates = [];
    for (var i = 29; i >= 0; i--) dates.push(addDays(today, -i));
    Promise.all(dates.map(function (d) { return fetchDay(area, d).catch(function () { return null; }); }))
      .then(function (days) {
        last30[key].days = days.filter(function (d) { return d && d.length; });
        render();
      });
    return null;
  }
  // Snittpris (kr/kWh exkl. moms) över dygnen: dygnets snitt och priset om bilen laddar under
  // dygnets billigaste perioder med den effekt och mängd som behövs varje dag.
  function contractStats(days, kwhPerDay, power) {
    if (!days || !days.length || !kwhPerDay || !power) return null;
    var need = kwhPerDay / power, sumAvg = 0, sumSmart = 0;
    days.forEach(function (day) {
      var w = 0, a = 0;
      day.forEach(function (sl) { var h = (sl.end - sl.start) / 3.6e6; a += sl.spot * h; w += h; });
      sumAvg += w ? a / w : 0;
      var got = 0, cost = 0, n = Math.min(need, w);
      day.slice().sort(function (x, y) { return x.spot - y.spot; }).some(function (sl) {
        var h = Math.min((sl.end - sl.start) / 3.6e6, n - got);
        cost += sl.spot * h; got += h;
        return got >= n - 1e-9;
      });
      sumSmart += got ? cost / got : 0;
    });
    return { avg: sumAvg / days.length, smart: sumSmart / days.length, n: days.length };
  }

  var MONTHS = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];

  function effectivePrice(spot, s) {
    return spot * (s.vat ? 1.25 : 1) + s.fees / 100;
  }

  // Diagram, dagens elpris och billigaste timmar visar själva elpriset,
  // utan nätavgift och påslag, så att de stämmer med elområdessidorna.
  function spotOnly(s) {
    return { vat: s.vat, fees: 0, power: s.power };
  }

  // Simulerar en laddning som startar vid startMs. Returnerar null om
  // prisdata saknas för att slutföra laddningen.
  // "Bilen ska vara klar": nästa gång klockan (svensk tid) visar den valda tiden. Priserna dit behöver
  // inte vara publicerade – då räcker alla laddningar som ryms i priserna.
  // Entydigt dagord för klartiden: idag, imorgon eller i övermorgon (svenska datum).
  // Hela tiden runt det billigaste passet då det är nästan lika billigt att ladda: var man än lägger laddningen där
  // blir den högst SPAN_ORE per kWh (eller 3 %) dyrare. Ger null när tiden knappt är längre än själva laddningen.
  var SPAN_ORE = 3;
  function cheapSpan(slots, s, now, best, energy, deadline) {
    if (!best) return null;
    var STEP = 5 * 6e4, Q = 15 * 6e4, len = best.end - best.start, b0 = best.start.getTime();
    var limit = best.cost + Math.max(SPAN_ORE / 100 * energy, Math.abs(best.cost) * .03);
    function ok(t) {
      var r = t < now ? null : simulate(slots, t, energy, s);
      return r && Math.abs(r.end - r.start - len) < 6e4 && r.cost <= limit + 1e-9 && r.avgift <= (best.avgift || 0) + 1 && r.niva <= (best.niva || 0) && (!deadline || r.end.getTime() <= deadline.getTime() + 1000) ? r : null;
    }
    var a = b0, z = b0, t;
    for (t = Math.ceil(b0 / STEP) * STEP - STEP; ok(t); t -= STEP) a = t;
    if (t < now && ok(now)) a = now;
    for (t = Math.floor(b0 / STEP) * STEP + STEP; ok(t); t += STEP) z = t;
    // Jämna kvartar inåt, om det billigaste passet ändå får plats.
    var from = a, to = z + len;
    if (a > now && Math.ceil(a / Q) * Q <= b0) from = Math.ceil(a / Q) * Q;
    if (Math.floor(to / Q) * Q >= b0 + len) to = Math.floor(to / Q) * Q;
    if (to - from < len + 30 * 6e4) return null;
    var worst = best.cost;
    for (t = from; t <= to - len; t += STEP) { var x = simulate(slots, t, energy, s); if (x) worst = Math.max(worst, x.cost); }
    // extra avrundas uppåt till närmaste 50 öre. latest: senaste start, avrundad nedåt till fem minuter.
    return { start: new Date(from), end: new Date(to), latest: new Date(Math.max(b0, Math.floor((to - len) / STEP) * STEP)),
      extra: Math.max(.5, Math.ceil((worst - best.cost - .005) * 2) / 2) };
  }
  function extraKr(span) { return span.extra % 1 ? kr(span.extra) : krHel(span.extra); }
  // "i kväll kl. 21:30 – imorgon kl. 08:15", eller "om du börjar senast kl. 02:15" när den redan pågår.
  function spanText(span, now, today) {
    var end = clockAt(span.end, span.start, today);
    return span.start.getTime() <= now + 1000 ? "om du börjar senast " + clockAt(span.latest, new Date(now), today) :
      dayWord(span.start, today) + " kl. " + hm(span.start) + (end.indexOf("kl. ") === 0 ? "–" + end.slice(4) : "\u00a0– " + end);
  }

  // Klartiden ligger före slutet på det billigaste passet: vad det kostar, eller "" när det inte spelar någon roll.
  function klartidText(slots, s, now, energy, nowRun, best, ready, today) {
    if (!ready || ready.tooLate || !best || s.contract !== "hour") return ""; // med fast pris eller månadspris är elen lika dyr hela dygnet
    var fri = cheapestRun(slots, s, now, energy, nowRun, null, false);
    if (!fri || fri.end.getTime() <= ready.at.getTime() + 1000) return "";
    var el = best.cost - fri.cost, avg = Math.round((best.avgift || 0) - (fri.avgift || 0));
    if (el + avg / (s.pass || 1) < .5) return "";
    var delar = [];
    if (Math.abs(el) >= .5) delar.push("laddningen ca " + kr(Math.abs(el)) + (el > 0 ? " dyrare" : " billigare"));
    if (Math.abs(avg) >= 1) delar.push("effektavgiften ca " + krHel(Math.abs(avg)) + (avg > 0 ? " högre" : " lägre") + " i månaden");
    if (!delar.length) return "";
    return "Billigast är " + (fri.start.getTime() <= now + 1000 ? "nu–" + passText(fri, today).split("–")[1] : dayWord(fri.start, today) + " kl.\u00a0" + passText(fri, today)) +
      ". Ska bilen vara klar kl.\u00a0" + s.ready + " blir " + delar.join(" och ") + ".";
  }
  // Snabbvalet följer tiden i fältet. En annan tid än 06, 07 och 08 hör till Egen.
  var klarEgen = false;
  function visaKlar() {
    var tid = $("ready").value.slice(0, 5);
    if (tid && !form.querySelector('input[name="klar"][value="' + tid + '"]')) klarEgen = true;
    form.querySelector('input[name="klar"][value="' + (klarEgen ? "egen" : tid) + '"]').checked = true;
    $("klar-egen").hidden = !klarEgen;
    $("ready-hint").hidden = !tid;
  }
  function renderKlartid(s, text, ready) {
    var box = $("ready-varning");
    if (!box || !ready || !text && !ready.tooLate) return;
    var b = document.createElement("strong");
    b.textContent = ready.tooLate ? "Bilen hinner inte bli klar till kl.\u00a0" + s.ready + "." : "Klartiden ligger utanför den billigaste tiden.";
    box.textContent = "";
    box.append(b, text ? " " + text : " Välj en senare tid, ladda till en lägre nivå eller starta nu.");
    box.hidden = false;
  }
  function readyDay(d, today) {
    var a = stockholmDate(d), n = Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) -
      Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))) / 864e5);
    return n <= 0 ? "idag" : n === 1 ? "imorgon" : "i övermorgon";
  }
  // Ögonblicket då klockan i Sverige visar tid ("07:00") ett visst datum. Finns tiden två gånger (oktober) gäller den
  // första, och finns den inte (mars) gäller omställningen.
  function klockslag(iso, tid) {
    var utc = Date.parse(iso + "T" + tid + ":00Z"), sommar = utc - 7.2e6, vinter = utc - 3.6e6;
    return hm(new Date(sommar)) === tid ? sommar : hm(new Date(vinter)) === tid ? vinter : Math.floor(vinter / 3.6e6) * 3.6e6;
  }
  // senast: senaste starten i ms för en klartid i ms.
  function readyDeadline(now, ready, senast) {
    if (!ready) return null;
    var idag = stockholmDate(new Date(now)), base = klockslag(idag, ready);
    if (base <= now) base = klockslag(addDays(idag, 1), ready);
    // Alltid närmaste klartiden. latest = senaste start som hinner; tooLate när den redan har passerat.
    var latest = senast(base);
    if (latest == null) latest = now - 6e4;
    return { at: new Date(base), latest: new Date(latest), tooLate: latest < now - 1000 };
  }

  function simulate(slots, startMs, energy, s) {
    var remaining = energy;
    var t = startMs;
    var cost = 0, extra = 0, kw = kwTopp(s);
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      if (sl.end.getTime() <= t) continue;
      var from = Math.max(t, sl.start.getTime());
      if (from > t + 1000) return null; // lucka i datan
      var hours = (sl.end.getTime() - from) / 3.6e6;
      var effekt = s.power, e = Math.min(remaining, hours * effekt);
      cost += e * effectivePrice(sl.spot, s);
      if (s.hogTid) extra += e * hogTidPris(s.hogTid, sl.start);
      if (s.natAndel) extra += e * natRorligt(s, sl.spot * 1.25);
      remaining -= e;
      if (remaining <= 1e-9) {
        // rank: det som jämförs när tiden väljs, med passets del av effektavgiften när den räknas med.
        var slut = from + (e / effekt) * 3.6e6, avgift = s.avgift ? s.avgift([[startMs, slut, kw]]) : 0;
        // En lägre effektnivå väljs om den kostar högst en krona mer per laddning.
        var niva = s.niva ? s.niva([[startMs, slut, kw]]) : 0;
        cost += extra;
        // jamnt: fast pris eller månadspris. Då är elen lika dyr hela dygnet och bara nätavgiften skiljer tiderna åt.
        var pris = s.jamnt ? extra : cost;
        return { cost: cost, extra: extra, pris: pris, niva: niva, avgift: avgift, rank: pris + avgift / (s.pass || 1) + niva, start: new Date(startMs), end: new Date(slut) };
      }
      t = sl.end.getTime();
    }
    return null;
  }

  // Det billigaste passet: starta nu (nowRun), eller vid början av varje kommande prisperiod
  // – med en vald klartid (deadline) bara de som hinner bli klara till dess.
  function cheapestRun(slots, s, now, energy, nowRun, deadline, onlyNow) {
    var inTime = function (r) { return r && (!deadline || r.end.getTime() <= deadline.getTime() + 1000); };
    var best = inTime(nowRun) ? nowRun : null;
    if (onlyNow) return best;
    // Först starter på hela perioder. Sedan pass som slutar när en period (eller klartiden) tar slut: de kan vara
    // billigare, och tas när de sparar minst 10 öre. Starten avrundas nedåt till hel minut så att passet hinner klart.
    var tryStart = function (st) {
      if (st <= now) return;
      var r = simulate(slots, st, energy, s);
      if (inTime(r) && (!best || r.rank < best.rank - 1e-9)) best = r;
    };
    slots.forEach(function (sl) { tryStart(sl.start.getTime()); });
    var quarter = best;
    best = null;
    slots.map(function (sl) { return sl.end.getTime(); }).concat(deadline ? [deadline.getTime()] : []).forEach(function (end) {
      var st = startFor(end, energy, s), rest = energy / s.power % 1;
      if (st != null) tryStart(Math.floor(st / 6e4) * 6e4);
      // Effektavgiften räknas per hel timme: delas det som inte fyller en timme lika på den första och den sista blir toppen lägst.
      if (!s.avgift || end % 3.6e6 !== 0) return;
      tryStart(Math.floor((end - rest * 1.8e6) / 6e4) * 6e4);
      if (energy / s.power < 3) tryStart(Math.floor((end - (1 + rest) * 1.8e6) / 6e4) * 6e4);
    });
    best = best && (!quarter || best.rank < quarter.rank - 0.1) ? best : quarter;
    // Med effektavgift kan den billigaste starten ligga på vilken minut som helst: sök vidare runt den bästa.
    if (best && s.avgift) [[60, 5], [4, 1]].forEach(function (x) {
      var fran = Math.floor(best.start.getTime() / 6e4) * 6e4, innan = best;
      for (var m = -x[0]; m <= x[0]; m += x[1]) tryStart(fran + m * 6e4);
      if (best.rank > innan.rank - .1) best = innan;
    });
    return best;
  }

  // Den dyraste starten på en hel timme bland priserna som finns.
  function dyrasteStart(slots, s, now, energy) {
    var ut = null;
    slots.forEach(function (sl) {
      if (sl.start.getTime() <= now || sl.start.getMinutes()) return;
      var p = simulate(slots, sl.start.getTime(), energy, s);
      if (p && (!ut || p.cost > ut.cost)) ut = p;
    });
    return ut;
  }

  function hourly(slots, s) {
    var map = {}, order = [];
    slots.forEach(function (sl) {
      // "2026-12-16T13+01:00": lokal timme plus tidszon, så att timmen som
      // upprepas när sommartiden slutar inte slås ihop.
      var k = sl.key.slice(0, 13) + sl.key.slice(19);
      if (!map[k]) {
        map[k] = { key: k, start: sl.start, end: sl.end, sum: 0, n: 0 };
        order.push(k);
      }
      map[k].sum += effectivePrice(sl.spot, s);
      map[k].n += 1;
      if (sl.end > map[k].end) map[k].end = sl.end;
    });
    return order.map(function (k) {
      var h = map[k];
      return { key: k, start: h.start, end: h.end, price: h.sum / h.n };
    });
  }

  // ---------- Rendering ----------

  // Mjuka övergångar när ett nytt elområde laddats.
  var animateNext = false, animating = false;
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function setVal(el, value, fmt) {
    el.setAttribute("data-v", value);
    // Själva animationen (rulla till nya värdet, färg för dyrare/billigare) sköts av siffror.js.
    var t = fmt(value);
    if (el.textContent !== t) el.textContent = t;
  }

  function playEnter() {
    if (reduceMotion) return;
    var res = $("results"), chart = $("chart");
    res.classList.remove("entering");
    chart.classList.remove("grow");
    void res.offsetWidth;
    res.classList.add("entering");
    chart.classList.add("grow");
    clearTimeout(playEnter.t);
    playEnter.t = setTimeout(function () {
      res.classList.remove("entering");
      chart.classList.remove("grow");
    }, 1400);
  }

  function utanDc(c) {
    return window.voltladdName(c) + " kan inte ladda på en laddare som bara ger likström (DC).";
  }
  function setStatus(msg, isError) {
    var el = $("status");
    el.textContent = msg || "";
    el.classList.toggle("error", !!isError);
  }

  // Temperaturen där besökaren är, i hela grader, i stället för mild, kall eller sträng vinter. null = inte vald.
  var winterTemp = null, winterTime = 0, tempNo = 0;
  // Nekad eller misslyckad position: då visas Mild, Kall och Sträng igen, även om det finns en äldre temperatur.
  var tempFel = false;
  var TEMP_ALDER = 600e3; // efter tio minuter hämtas temperaturen på nytt när sidan laddas
  // Temperaturen kommer från besökarens plats. Då behövs inget vinterval, bara reglaget som slår av och på.
  function tempFunnen() { return winterTemp != null && winterTime > 0 && !tempFel; }
  // Elområdet som hittades med platsen. Då är de andra låsta, tills besökaren trycker på Välj själv eller letar igen.
  // På sidorna för ett elområde (elpris-se3 m.fl.) byter rutorna sida, så där låses inget.
  var omrLast = "";
  function placeraLas() {
    var last = !!omrLast && !pageArea;
    form.querySelectorAll('input[name="area"]').forEach(function (i) { i.disabled = last; });
    document.querySelector(".area-pick").classList.toggle("last", last);
    $("area-las").hidden = !last;
  }
  // Temperaturen ligger under Räkna med temperatur i Fler inställningar.
  function placeraTemp() {
    var funnen = tempFunnen();
    $("winter-label").hidden = document.querySelector(".winter-seg").hidden = funnen;
    // Den egna temperaturknappen behövs bara på sidorna för ett elområde, och när temperaturen kom med en länk eller platsen nekats.
    $("winter-here-falt").hidden = !pageArea && (winterTemp == null || funnen);
    $("temp-falt").hidden = !$("winter").checked;
    $("temp-nu").textContent = $("winter").checked && winterTemp != null ? window.voltladdLevel(winterLevel()).name : "";
  }
  function winterLevel() {
    if (winterTemp != null) return "t" + winterTemp;
    var v = (form.querySelector('input[name="winter-level"]:checked') || {}).value;
    return !v || v === "off" ? "mild" : v;
  }
  function setWinterTemp(level, time) {
    var m = /^t(-?\d{1,2})$/.exec(level || "");
    winterTemp = m ? +m[1] : null;
    winterTime = m && +time || 0;
    tempNo++; // ett svar som är på väg gäller inte längre
    $("winter-here").disabled = false;
    $("winter-here-status").textContent = "";
    if (m) form.querySelectorAll('input[name="winter-level"]').forEach(function (i) { i.checked = false; });
  }
  // Mild, Kall och Sträng visar läget: inget av dem när temperaturen där man är används.
  function syncWinterPick() {
    if (!$("winter").checked) return; // dolt: valet finns kvar när reglaget slås på igen
    var now = form.querySelector('input[name="winter-level"]:checked');
    var v = winterTemp != null ? "" : now && now.value !== "off" ? now.value : "mild";
    form.querySelectorAll('input[name="winter-level"]').forEach(function (i) { i.checked = i.value === v; });
  }
  // Knappen under elområdena hämtar både elområdet och temperaturen, och visar vad den hittade.
  function renderHere() {
    var btn = $("area-here"), text = btn.querySelector("small");
    if (btn.disabled) return;
    if (!renderHere.text) renderHere.text = [btn.querySelector("b").textContent, text.textContent];
    var hittat = omrLast && !pageArea, temp = hittat && tempFunnen() && $("winter").checked;
    btn.querySelector("b").textContent = !hittat ? renderHere.text[0] : omrLast + (temp ? " och " + window.voltladdLevel(winterLevel()).name : "") + " där du är";
    text.textContent = !hittat ? renderHere.text[1] : (temp ? "Temperaturen hämtad " + hamtad() + " från SMHI. " : "") + "Tryck för att uppdatera.";
  }
  function hamtad() {
    var d = new Date(winterTime);
    return (stockholmDate(d) === stockholmDate(new Date()) ? "" : d.toLocaleDateString("sv-SE", { timeZone: TZ, day: "numeric", month: "long" }) + " ") + "kl. " + hm(d);
  }
  function renderWinterTemp() {
    renderHere();
    var btn = $("winter-here"), on = $("winter").checked && winterTemp != null;
    btn.setAttribute("aria-pressed", String(on));
    if (btn.disabled) return;
    btn.querySelector("b").textContent = on ? window.voltladdLevel(winterLevel()).name + (winterTime ? " där du är" : "") : "Använd temperaturen där jag är";
    btn.querySelector("small").textContent = !on ? "" : winterTime ? "Hämtad " + hamtad() + " från SMHI. Tryck för att uppdatera." : "Tryck för att hämta temperaturen där du är.";
  }
  // Positionen avrundas till ungefär en kilometer och skickas bara till SMHI. Den sparas inte.
  // quiet: uppdatering utan tryck, som inte visar något om den misslyckas.
  function fetchTemp(quiet, klar, fel) {
    var mine = ++tempNo, btn = $("winter-here"), status = $("winter-here-status");
    var done = function (err, nekad) {
      if (mine !== tempNo) return;
      btn.disabled = false;
      status.textContent = quiet && !nekad ? "" : err || "";
      status.classList.remove("visually-hidden");
      if (!quiet || nekad) tempFel = true;
      if (fel) fel();
      renderWinterTemp();
      placeraTemp();
      syncWinterPick();
    };
    if (!navigator.geolocation) return done("Din webbläsare kan inte visa var du är. Välj under Vinter i stället.");
    if (!quiet) {
      btn.disabled = true;
      btn.querySelector("b").textContent = "Hämtar temperaturen …";
      btn.querySelector("small").textContent = "";
      status.textContent = "";
    }
    navigator.geolocation.getCurrentPosition(function (p) {
      if (mine !== tempNo) return;
      var ctl = window.AbortController ? new AbortController() : null;
      var stop = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
      fetch("https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/" +
        p.coords.longitude.toFixed(2) + "/lat/" + p.coords.latitude.toFixed(2) + "/data.json", ctl ? { signal: ctl.signal } : {}).then(function (r) {
        if (r.status === 404) throw new Error("utanför");
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).then(function (d) {
        var now = Date.now(), best = null, gap = 3 * 3600e3; // prognosen för timmen närmast nu
        d.timeSeries.forEach(function (t) {
          var g = Math.abs(new Date(t.time || t.validTime) - now), v = t.data && t.data.air_temperature;
          if (g < gap && typeof v === "number" && v > -60 && v < 50) { gap = g; best = v; }
        });
        if (best == null) throw new Error("ingen temperatur");
        if (mine !== tempNo || quiet && !klar && !$("winter").checked) return;
        tempFel = false;
        setWinterTemp("t" + (Math.round(best) || 0), now);
        $("winter").checked = true;
        if (klar) klar(window.voltladdLevel(winterLevel()).name);
        render();
        status.classList.add("visually-hidden"); // knappen visar det redan, men skärmläsare ska få höra det
        if (!quiet) status.textContent = "Räknar med " + window.voltladdLevel(winterLevel()).name + ".";
      }).catch(function (e) {
        done(e.message === "utanför" ? "SMHI har ingen prognos där du är. Välj under Vinter i stället."
          : "Kunde inte hämta temperaturen just nu. Försök igen, eller välj under Vinter.");
      }).then(function () { clearTimeout(stop); });
    }, function (err) {
      done(err.code === 1 ? "Du har inte gett sajten tillgång till din position. Tillåt det i webbläsaren, eller välj under Vinter."
        : "Kunde inte hitta var du är just nu. Välj under Vinter i stället.", err.code === 1);
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: quiet ? 60000 : 0 });
  }

  function renderWinterNote(s) {
    syncWinterPick();
    placeraTemp();
    placeraLas();
    renderWinterTemp();
    var w = winterOf(s);
    if (!w) { $("winter-note").textContent = "I kyla drar bilen mer, och mer av elen går förlorad i laddningen."; return; }
    var car = findCar(s.car), use = useFactor(s);
    var more = Math.round((use - 1) * 100), range = Math.round((1 - 1 / use) * 100);
    if (!more) {
      $("winter-note").textContent = "Vid " + w.name + " drar bilen ungefär som vanligt, så inget läggs på för vintern.";
      return;
    }
    $("winter-note").textContent = "Bilen drar ca " + more + " % mer el" +
      (car ? " (ca " + mil12(car.mil * use) + " i stället för " + mil12(car.mil) + " kWh/mil)" : "") +
      " och räckvidden blir ca " + range + " % kortare." +
      (s.losses ? " Laddförlusterna ökar till ca " + Math.round((1 - w.loss) * 100) + " %, eftersom batteriet värms under laddningen." : "") +
      " Förvärmer du bilen medan den laddar blir skillnaden mindre.";
  }

  // Ihopfällda inställningar: valen på en rad, och Ändra öppnar allt. Bara det som inte redan
  // syns ovanför tas med: bilens namn på startsidan, området på elområdessidorna.
  function avtalText(s) { return s.contract === "fixed" ? "Fast pris" + (s.contractFixed != null ? "\u00a0" + num(s.contractFixed) + "\u00a0öre" : "") : s.contract === "month" ? "Månadspris" : "Kvartspris"; }
  function effektText(s) { return num(s.powerRaw) + "\u00a0kW" + (s.power < s.utanSakring - .05 ? " (säkringen klarar " + num(s.power) + ")" : s.powerDc && s.powerSel === "custom" && findCar(s.car) && !findCar(s.car).dc ? " likström" : findCar(s.car) && !s.dcActive && s.power < s.powerRaw ? " (bilen tar " + num(s.power) + ")" : ""); }
  function bolagText(s) { return s.effektBolag === "annat" ? "Annat nätbolag" : EFFEKT_INGEN[s.effektBolag] || EFFEKT[s.effektBolag].namn; }
  // De aktuella valen under varje rubrik, så att de syns även när gruppen är stängd.
  function renderGrupper(s) {
    var w = winterOf(s), t = w ? w.text : "utan vinterpåslag";
    var rader = {
      avtal: [avtalText(s), felOmrade(s) ? "kontrollera nätbolaget" : s.effekt ? bolagText(s) : "inget nätbolag valt", num(s.fees, 1) + "\u00a0öre i avgifter"],
      hemma: [s.effektSakring ? s.effektSakring + "\u00a0A" : "", effektText(s)],
      temp: [t.charAt(0).toUpperCase() + t.slice(1), s.losses ? num((1 - lossFactor(s)) * 100, 0) + "\u00a0% förluster" : "utan laddförluster"],
      mil: [s.milPerMonth != null ? num(s.milPerMonth) + "\u00a0mil/månad" : "Inte ifylld"]
    };
    Object.keys(rader).forEach(function (k) {
      var ut = $("g-" + k + "-text"), rad = rader[k].filter(Boolean).join(" · ");
      if (ut.textContent !== rad) ut.textContent = rad;
    });
  }
  function renderSettingsSummary(s) {
    renderGrupper(s);
    var out = $("settings-summary-text");
    if (!out) return;
    var parts = [], shown = findCar(s.car) && $("car-facts");
    if (!document.querySelector("[data-area]")) parts.push(s.area || "Välj elområde");
    if (!shown) parts.push(s.car === "custom" ? "Annan bil, " + num(s.battery) + "\u00a0kWh" : carLabel(s.car).replace(/ \(\d{4}[^)]*\)$/, ""));
    parts.push(avtalText(s), effektText(s));
    if (s.effekt) parts.push(bolagText(s));
    if (s.winter) parts.push("Vinter" + (winterOf(s).temp == null ? "\u00a0–\u00a0" : "\u00a0") + winterOf(s).name);
    var key = parts.join("|");
    if (out.getAttribute("data-key") === key) return;
    out.setAttribute("data-key", key);
    out.textContent = "";
    parts.forEach(function (t, i) {
      var el = document.createElement("span"); // en del bryts aldrig mitt i, punkten följer med delen före
      el.textContent = t + (i < parts.length - 1 ? " ·" : "");
      out.append(el, " ");
    });
  }
  // Öppna och stäng inställningarna mjukt. Bara transform och opacity animeras (FLIP): allt nedanför
  // glider från sin gamla plats till sin nya, och det som dyker upp tonas in. Telefonen behöver då inte
  // räkna om sidans layout i varje bildruta, vilket gjorde det hackigt när höjden animerades.
  var settingsReady = false, settingsAnimEnd = null;
  function setCollapsed(c) {
    if (!$("settings-summary")) return;
    // Bred skärm: första gången byter sidan spalter, och då finns inget att glida från.
    var byter = innerWidth >= 1000 && !form.closest("main").classList.contains("tva");
    var calm = settingsReady && !byter && !matchMedia("(prefers-reduced-motion: reduce)").matches && form.classList.contains("collapsed") !== c;
    settingsReady = true;
    if (!calm) return applyCollapsed(c);
    if (settingsAnimEnd) settingsAnimEnd();
    // Det som flyttas: inställningarnas sektion och allt efter den på sidan, plus sidfoten.
    var sec = form.closest("section") || form, movers = [];
    for (var el = sec; el; el = el.nextElementSibling) movers.push(el);
    var foot = document.querySelector("body > footer"); if (foot) movers.push(foot);
    var kids = Array.prototype.slice.call(form.children);
    var shown = kids.map(function (k) { return k.offsetParent !== null; });
    var y0 = movers.map(function (m) { return m.getBoundingClientRect().top; });
    applyCollapsed(c);
    var y1 = movers.map(function (m) { return m.getBoundingClientRect().top; });
    var dist = 0;
    movers.forEach(function (m, i) {
      var d = y0[i] - y1[i];
      if (Math.abs(d) < 1) return;
      dist = Math.max(dist, Math.abs(d));
      m.style.transition = "none";
      m.style.transform = "translateY(" + d + "px)";
    });
    kids.forEach(function (k, i) { if (!shown[i] && k.offsetParent !== null) k.classList.add("ss-in"); });
    var ms = Math.round(Math.min(620, Math.max(360, 300 + dist * 0.18)));
    document.body.offsetHeight; // starta från den gamla platsen
    movers.forEach(function (m) {
      if (!m.style.transform) return;
      m.style.transition = "transform " + ms + "ms cubic-bezier(.25,.8,.25,1)";
      m.style.transform = "";
    });
    var t = setTimeout(done, ms + 60);
    function done() {
      clearTimeout(t);
      settingsAnimEnd = null;
      movers.forEach(function (m) { m.style.transition = m.style.transform = ""; });
      kids.forEach(function (k) { k.classList.remove("ss-in"); });
    }
    settingsAnimEnd = done;
  }
  function applyCollapsed(c) {
    form.classList.toggle("collapsed", c);
    if (c) form.closest("main").classList.add("tva"); // bred skärm: rubriken och bilen till vänster, svaret till höger
    $("settings-summary").hidden = !c;
    // Elområdet fälls ihop tillsammans med bilen – utom på elområdessidorna, som handlar om området.
    $("area-card").hidden = c && !document.querySelector("[data-area]");
    $("settings-edit").setAttribute("aria-expanded", String(!c));
    renderHero();
    if (currentSlots) render();
  }

  // Batteriet: grått finns redan i bilen, grönt är det som laddas. Samma reglage som i appen.
  // De två fälten (Batteri nu och Ladda till) ligger osynliga i det, för tangentbord och skärmläsare.
  var battDrag = null; // { low, raw }: kanten som dras följer fingret, värdet stannar på hela 5 %
  function drawBatt() {
    var bar = $("batt-bar"), w = bar.clientWidth, v0 = +$("from").value, v1 = +$("to").value;
    var a = battDrag && battDrag.low ? battDrag.raw : v0, b = battDrag && !battDrag.low ? battDrag.raw : v1;
    var has = w * a / 100, neu = Math.max(0, w * (b - a) / 100), rest = Math.max(0, w - has - neu);
    var first = v0 + "\u00a0%", last = v1 + "\u00a0%", both = v0 + " till " + v1 + "\u00a0%";
    // Siffrorna står där de får plats, så att de aldrig krockar.
    var iGratt = has >= 61, iGront = neu >= (iGratt ? 80 : v1 === 100 ? 156 : 146), efter = rest >= 60;
    // Smala skärmar: ryms inte båda efter det gröna står den första i det gröna, om den får plats.
    var delad = !iGratt && !iGront && rest < 120 && neu >= 80;
    bar.style.setProperty("--a", a + "%");
    bar.style.setProperty("--b", b + "%");
    bar.classList.toggle("smal", neu < 28);
    var t = bar.querySelectorAll("b");
    t[0].textContent = !iGratt ? "" : iGront || efter ? first : has >= 122 ? both : "";
    t[1].textContent = !iGratt && iGront || delad && efter ? first : "";
    t[2].textContent = iGront || delad && !efter ? last : "";
    t[3].textContent = iGront ? "" : iGratt || delad ? (efter ? last : "") : both;
  }
  function renderBatt(s) {
    drawBatt();
    var c = findCar(s.car), kwh = s.battery * (s.to - s.from) / 100, out = $("batt-sum");
    out.textContent = "";
    if (!s.car || !(kwh > 0)) return;
    var k = document.createElement("b"); k.textContent = num(kwh, 0) + "\u00a0kWh";
    out.append(k);
    if (!(s.power > 0) || c && !c.dc && s.powerSel === "custom" && s.powerDc) return; // kan inte ladda där
    if (s.fullt) { out.append(" · laddningen pausad"); return; } // huset tar hela säkringen
    var h = document.createElement("b"); h.textContent = duration(kwh / lossFactor(s) / s.power);
    out.append(" · ca ", h);
  }
  function startBatt() {
    var bar = $("batt-bar"), g = null;
    var satt = function (low, raw) {
      var f = $("from"), to = $("to"), el = low ? f : to;
      raw = low ? Math.min(+to.value - SOC_STEP, Math.max(0, raw)) : Math.max(+f.value + SOC_STEP, Math.min(100, raw));
      if (battDrag) battDrag.raw = raw;
      var v = String(Math.round(raw / SOC_STEP) * SOC_STEP);
      if (v !== el.value) { matSteg("3-andrat"); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }
      drawBatt();
    };
    bar.addEventListener("pointerdown", function (e) {
      if (e.button || g) return;
      var p = (e.clientX - bar.getBoundingClientRect().left) / bar.clientWidth * 100, f = +$("from").value, t = +$("to").value;
      g = { id: e.pointerId, x: e.clientX, p: p, low: Math.abs(p - f) < Math.abs(p - t) || p < f, f: f, t: t, on: false };
    });
    bar.addEventListener("pointermove", function (e) {
      if (!g || e.pointerId !== g.id) return;
      var d = e.clientX - g.x;
      if (!g.on) {
        if (Math.abs(d) < 4) return;
        g.on = true;
        try { bar.setPointerCapture(e.pointerId); } catch (err) { /* äldre webbläsare */ }
        battDrag = { low: g.low, raw: 0 };
        bar.classList.add("drar");
      }
      // Kanten flyttas lika långt som fingret, utan att hoppa till det.
      satt(g.low, (g.low ? g.f : g.t) + d / bar.clientWidth * 100);
    });
    var slut = function (e) {
      if (!g || e.pointerId !== g.id) return;
      var on = g.on, low = g.low, klick = !on && e.type === "pointerup" && e.pointerType === "mouse" ? g.p : null;
      g = null; battDrag = null;
      bar.classList.remove("drar");
      if (klick != null) satt(low, klick); // med mus går det också att klicka
      if (on || klick != null) $(low ? "from" : "to").dispatchEvent(new Event("change", { bubbles: true }));
      drawBatt();
    };
    ["pointerup", "pointercancel"].forEach(function (n) { addEventListener(n, slut); });
    if (window.ResizeObserver) new ResizeObserver(drawBatt).observe(bar);
    else addEventListener("resize", drawBatt);
  }

  // Elområdet där besökaren är. Positionen jämförs med gränserna i webbläsaren och skickas inte vidare.
  // Gränserna är förenklade, så nära en gräns står det att elräkningen avgör.
  var areaNo = 0;
  function areaAt(lon, lat, rings) {
    var kx = Math.cos(lat * Math.PI / 180) * 111.2, ky = 111.2;
    return ["SE1", "SE2", "SE3", "SE4"].map(function (a) {
      var inne = false, km = Infinity;
      rings[a].forEach(function (r) {
        for (var i = 0, n = r.length; i < n; i += 2) {
          var k = (i + 2) % n, ax = (r[i] / 1000 - lon) * kx, ay = (r[i + 1] / 1000 - lat) * ky, bx = (r[k] / 1000 - lon) * kx, by = (r[k + 1] / 1000 - lat) * ky;
          if (ay > 0 !== by > 0 && 0 < (bx - ax) * -ay / (by - ay) + ax) inne = !inne;
          var dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
          km = Math.min(km, Math.hypot(ax + u * dx, ay + u * dy));
        }
      });
      return { area: a, km: inne ? 0 : km };
    }).sort(function (x, y) { return x.km - y.km; });
  }
  // quiet: uppdatering utan tryck, som inte visar något om den misslyckas eller om området är detsamma.
  function findArea(quiet) {
    var mine = ++areaNo, btn = $("area-here"), status = $("area-here-status"), namn = btn.querySelector("b");
    var done = function (text) {
      if (mine !== areaNo) return;
      btn.disabled = false;
      renderHere();
      status.classList.remove("visually-hidden");
      status.textContent = text;
    };
    if (!navigator.geolocation) return done("Din webbläsare kan inte visa var du är. Välj elområde i listan i stället.");
    if (quiet) done = function () {};
    else {
      btn.disabled = true;
      namn.textContent = "Letar …";
      status.textContent = "";
    }
    var granser = fetch("data/elomraden.json").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    granser.catch(function () { /* visas nedan */ });
    navigator.geolocation.getCurrentPosition(function (p) {
      granser.then(function (d) {
        if (mine !== areaNo) return;
        var n = areaAt(p.coords.longitude, p.coords.latitude, d);
        if (n[0].km > 10) return done("Du verkar vara utanför Sverige. Välj elområde i listan i stället.");
        var a = n[0].area, radio = form.querySelector('input[name="area"][value="' + a + '"]');
        if (quiet && (sharedView || !omrLast || a === omrLast)) return;
        omrLast = a;
        done("Du är i " + a + "." + (n[1].km < 30 ? " Det är nära gränsen till " + n[1].area + ", så kontrollera på elräkningen." : ""));
        // Knappen visar området. Skärmläsare får höra det, men texten syns bara när den säger något mer.
        status.classList.toggle("visually-hidden", !quiet && !pageArea && n[1].km >= 30);
        // Temperaturen hämtas också, som knappen säger.
        var medTemp = function () {
          if (quiet) return; // hämtas för sig
          fetchTemp(true, function (namn) {
            if (mine === areaNo) status.textContent += " Räknar med " + namn + " där du är. Det ändrar du under Fler inställningar.";
          }, function () {
            if (mine !== areaNo) return;
            status.classList.remove("visually-hidden");
            status.textContent += " Temperaturen kunde inte hämtas just nu. Tryck igen om en stund.";
          });
        };
        sharedView = false;
        if (radio.checked) { render(); return medTemp(); }
        form.querySelectorAll('input[name="area"]').forEach(function (i) { i.disabled = false; });
        radio.checked = true;
        areaFound = true;
        radio.dispatchEvent(new Event("input", { bubbles: true }));
        areaFound = false;
        render(); // låser det nya området
        medTemp();
      }).catch(function () { done("Kunde inte hämta gränserna just nu. Försök igen, eller välj elområde i listan."); });
    }, function (err) {
      if (err.code === 1) { tempFel = true; placeraTemp(); syncWinterPick(); }
      done(err.code === 1 ? "Du har inte gett sajten tillgång till din position. Tillåt det i webbläsaren, eller välj elområde i listan."
        : "Kunde inte hitta var du är just nu. Försök igen, eller välj elområde i listan.");
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: quiet ? 60000 : 0 });
  }
  var areaFound = false;

  var askWinter = false; // kom hit för att räkna med vinter: då visas alla inställningar direkt
  function render() {
    renderPhoto();
    renderHero();
    var s = readSettings();
    renderCarUse(s);
    renderBatt(s);
    $("custom-battery-field").hidden = s.car !== "custom";
    $("custom-power-field").hidden = s.powerSel !== "custom";
    var pick = form.querySelector('input[name="power-pick"][value="' + s.powerSel + '"]');
    if (pick) pick.checked = true;
    renderContractNote(s);
    renderWinterNote(s);
    renderEffektNote(s);
    renderSettingsSummary(s);
    saveSettings(s);
    if ($("settings-reset")) $("settings-reset").hidden = !settingsChanged();
    var noCar = !s.car;
    form.querySelectorAll("[data-collapse]").forEach(function (b) { b.hidden = noCar; });
    $("results").classList.toggle("no-car", noCar);
    $("pick-card").hidden = !noCar;
    // Första besöket visar bara de två stegen. Batteriet och resten kommer när bilen är vald.
    form.classList.toggle("ny", noCar && !askWinter);
    if ($("car-clear")) $("car-clear").hidden = noCar;
    if ($("ready-clear")) $("ready-clear").hidden = !s.ready;
    visaKlar();
    if ($("ready-varning")) $("ready-varning").hidden = true; // visas av renderKlartid när tiden kostar något
    if ($("ready")) $("ready").parentNode.classList.toggle("is-empty", !$("ready").value);
    // Bilens inbyggda laddare sätter taket: tona ner effekter som inte gör skillnad, och förklara
    // när den valda effekten är högre än bilen klarar.
    var capCar = findCar(s.car), capDc = s.dcActive, sakringA = valdSakring();
    var capVer = version(capCar, s.powerSel === "custom"), egenHogst = hogstEgen(capCar, s.powerRaw, capDc), tvaBil = tvafas(s, capVer), stegen = tvaBil ? tvaSteg(capVer) : capVer && capVer.fas ? ENFAS : TREFAS;
    $("power-steg").textContent = (stegen === ENFAS ? "En fas: " : tvaBil ? "Två faser: " : "Trefas: ") + stegen.filter(function (x) { return !sakringA || x[0] <= sakringA; }).map(function (x, i, alla) {
      return (i && i === alla.length - 1 ? " och " : i ? ", " : "") + x[0] + "\u00a0A " + (i ? "" : "ger ") + num(x[1]) + "\u00a0kW";
    }).join("") + "." + (sakringA ? " Med din huvudsäkring på " + sakringA + "\u00a0A går det att välja högst " + num(egenHogst) + "\u00a0kW" + (capVer && capVer.fas && !capDc ? " för den här bilen" : "") + "." : "");
    $("power-custom").max = egenHogst;
    $("power-sakring").hidden = !(sakringA && sakringA < 32);
    $("power-sakring").textContent = sakringA ? "7,4 och 22\u00a0kW kräver 32\u00a0A och går inte att välja med din huvudsäkring på " + sakringA + "\u00a0A." : "";
    form.querySelectorAll('input[name="power-pick"]').forEach(function (r) {
      var v = Number(r.value);
      r.disabled = !!sakringA && sakringA < 32 && (v === 7.4 || v === 22);
      r.closest("label").classList.toggle("off", r.disabled);
      r.closest("label").classList.toggle("over", !!capCar && !capDc && !r.checked && v > 0 && carPower(v, capCar) < v);
    });
    var capEl = $("power-cap");
    if (capEl) {
      var sakrad = s.power < s.utanSakring - .05, ejDc = !!capCar && !capCar.dc && s.powerSel === "custom" && s.powerDc, limited = !!capCar && !capDc && !ejDc && !sakrad && s.power < s.powerRaw;
      capEl.hidden = !limited;
      capEl.textContent = "";
      var dcTillval = capCar && capCar.dcVal ? "Det gäller bara om bilen har uttag för snabbladdning (" + (capCar.uttag || "CCS") + "), som är tillval." : "";
      if (capDc && !sakrad && (capCar ? s.power < s.powerRaw : s.powerRaw > 50)) {
        capEl.hidden = false;
        var capD = document.createElement("strong");
        if (capCar) {
          capD.textContent = window.voltladdName(capCar) + " snabbladdar i snitt med ca " + num(s.power, 0) + "\u00a0kW.";
          capEl.append(capD, " Det motsvarar ca " + capCar.dc + " min från 10 till 80 %, även om laddaren ger " + num(s.powerRaw) +
            "\u00a0kW, eftersom effekten avtar under laddningen. " + (s.to > 80 ? "Du laddar över 80 %, där bilen laddar mycket långsammare, så räkna med längre tid än vi visar." : "Över 80 % och i kyla tar det längre tid.") +
            (capCar.dcVal ? " " + dcTillval : "") +
            (s.losses ? " Förlusterna räknas som hemma, där elmätaren sitter före laddboxen. På publika snabbladdare betalar du för mindre förluster, ca 5 %." : ""));
        } else {
          capD.textContent = "Teoretisk laddtid.";
          capEl.append(capD, " Räknat med konstant effekt. I verkligheten avtar effekten under laddningen, så det tar längre tid.");
        }
      }
      if (ejDc) {
        capEl.hidden = false;
        capEl.append(utanDc(capCar) + " Stäng av valet för likström om laddaren ger växelström. ");
      }
      if (limited) {
        var capB = document.createElement("strong");
        if (capVer.fas === 1) {
          // Enfasbilar tar bara en av laddboxens tre faser.
          capB.textContent = window.voltladdName(capCar) + " laddar bara på en fas.";
          capEl.append(capB, " Med " + num(s.powerRaw) + "\u00a0kW blir det därför " + num(s.power) + "\u00a0kW.");
        } else if (capVer.fas === 2 && !capVer.enfas && s.powerRaw <= 7.4) {
          capB.textContent = window.voltladdName(capCar) + " laddar på två faser.";
          capEl.append(capB, " Med en 1-fasladdbox på " + num(s.powerRaw) + "\u00a0kW blir det därför högst " + num(s.power) + "\u00a0kW.");
        } else {
          capB.textContent = window.voltladdName(capCar) + " laddar högst " + num(s.power) + "\u00a0kW hemma.";
          capEl.append(capB, " Med " + num(s.powerRaw) + "\u00a0kW blir laddtiden densamma som med " + num(s.power) +
            "\u00a0kW, eftersom bilens inbyggda laddare sätter taket.");
        }
      }
      if (capDc && dcTillval && capEl.hidden) {
        capEl.hidden = false;
        capEl.textContent = dcTillval;
      }
      if (s.fullt) {
        capEl.hidden = false;
        capEl.append((capEl.textContent ? " " : "") + fulltText(s));
      } else if (sakrad) {
        var capS = document.createElement("strong"), fas = faser(s.powerRaw, capDc ? null : capCar, s.powerSel === "custom");
        capS.textContent = "Huvudsäkringen på " + s.effektSakring + "\u00a0A räcker till ca " + num(s.power) + "\u00a0kW.";
        capEl.hidden = false;
        capEl.append(capS, " Vi räknar med att bilen laddar på " + ["en fas", "två faser", "tre faser"][fas - 1] + " och att huset drar ca " + HUS_NATT +
          "\u00a0kW samtidigt" + (s.varme && s.varme !== "fjarr" ? ", utöver värmen. " + varmeText(s) : ".") + (s.power < fas * 1.38 - .01 ? " Laddboxar behöver minst 6\u00a0A per fas, så laddningen pausas när värmen går för fullt." : "") +
          " Laddboxen behöver lastbalansering, och drar huset mer tar laddningen längre tid.");
      }
      if (s.fri && s.fri(12) < s.power - .05 && !s.fullt) {
        var dagKw = s.fri(12);
        var redan = !capEl.hidden, langre = document.createElement("strong"); // redan: effekten och att det tar längre tid står i texten före
        langre.textContent = "Kan ta lite längre tid.";
        capEl.append(redan ? "" : langre, (redan ? "" : " Vi räknar med " + num(s.power) + "\u00a0kW.") + " När huset" + (varmeEffekt(s) ? " och värmen" : "") + " drar som mest, ca " + num(husProfil(s).hus) + "\u00a0kW, " +
          (dagKw < .05 ? "pausas laddningen." : "sänks bilen till ca " + num(dagKw) + "\u00a0kW.") +
          " Det är inte inräknat i laddtiden: varje sådan timme gör laddningen ca " + Math.round((1 - dagKw / s.power) * 60) + "\u00a0minuter längre.");
        capEl.hidden = false;
      }
      if (s.powerSel === "2.3") {
        var capU = document.createElement("strong");
        capU.textContent = "Ladda inte regelbundet i ett vanligt uttag.";
        if (!capEl.hidden) capEl.append(" ");
        capEl.hidden = false;
        capEl.append(capU, " Det är inte gjort för hög belastning under många timmar. Elsäkerhetsverket rekommenderar en laddbox. ");
        var capA = document.createElement("a");
        capA.href = "laddbox.html";
        capA.textContent = "Så väljer du laddbox →";
        capEl.append(capA);
      }
      // Källorna är oense om bilens laddare (acKan i cars.js).
      if (capCar && capCar.acKan && !capDc && s.power > capCar.acKan + .05) {
        var kanB = document.createElement("strong"), kanK = document.createElement("button");
        kanB.textContent = "Bilen kan ha en laddare på " + num(capCar.acKan) + "\u00a0kW.";
        kanK.type = "button"; kanK.className = "link-btn"; kanK.textContent = "Räkna med " + num(capCar.acKan) + "\u00a0kW";
        kanK.addEventListener("click", function () {
          $("power").value = "custom"; $("power-custom").value = capCar.acKan; $("power-dc").checked = false;
          effektVal = effektFore = null;
          render();
        });
        capEl.append(capEl.hidden ? "" : " ", kanB, " Uppgifterna skiljer sig, så kontrollera vad din har. Med den tar laddningen ca " +
          duration(s.battery * Math.max(0, s.to - s.from) / 100 / lossFactor(s) / capCar.acKan) + ". ", kanK);
        capEl.hidden = false;
      }
      // Bilen finns med en annan inbyggd laddare: visa vad den ger och hur man räknar med den.
      if (capCar && capCar.acAlt && !capDc) {
        var alt = sakradEffekt(s, altPower(s.powerRaw, capCar), capCar.acAlt, capCar, true), altB = document.createElement("strong");
        var altHours = s.battery * Math.max(0, s.to - s.from) / 100 / lossFactor(s) / alt;
        if (bilVer === capCar.id) {
          capEl.append(capEl.hidden ? "" : " ");
          capEl.hidden = false;
          altB.textContent = "Räknat med versionen som tar " + num(capCar.acAlt) + "\u00a0kW.";
          capEl.append(altB, " Kontrollera att din bil har den. ", laddarKnapp(false, "Räkna med vanlig laddare, " + num(capCar.ac) + "\u00a0kW", "power-cap"));
        } else if (Math.abs(alt - s.power) > 0.05 && alt && capCar.acAlt <= hogstEgen(capCar, capCar.acAlt, false)) {
          if (alt > s.power || capCar.acAlt < capCar.ac) {
            capEl.append(capEl.hidden ? "" : " ");
            capEl.hidden = false;
            altB.textContent = "Bilen finns även med en laddare på " + num(capCar.acAlt) + "\u00a0kW" + (capCar.acNar ? ", " + capCar.acNar : "") + ".";
            capEl.append(altB, (altHours ? " Då tar laddningen ca " + duration(altHours) + "." : "") +
              " ", laddarKnapp(true, "Räkna med " + num(capCar.acAlt) + "\u00a0kW-laddaren", "power-cap"));
          }
        }
      }
    }
    visaFel(s);
    var nat = valdNatAvgift(), ore1 = function (x) { return num(x, 1); }, egetBelopp = feesEgen && !s.feesFel;
    $("fees-hint").textContent = s.feesGuess
      ? "Tomt fält = ca " + s.fees + " öre/kWh. Fyll i ditt eget från elräkningen, inkl. moms, men utan fasta månadsavgifter."
      : egetBelopp ? "Ditt eget belopp, inkl. moms, utan fasta månadsavgifter." + (nat ? " Töm fältet för att använda " + nat.namn + ", ca " + ore1(nat.summa) + "\u00a0öre." : "")
      : nat ? "För " + nat.namn + ": " + ore1(nat.skatt) + " öre energiskatt, " + (nat.andel ? "ca " : "") + ore1(nat.nat) + " öre nätavgift och ca " + PASLAG + " öre påslag, inkl. moms." +
        (nat.andel ? " Nätavgiften är " + ore1(nat.fast) + " öre plus " + num(nat.andel) + " % av elpriset, här räknat på ett elpris på " + num(SPOT_SNITT / 100) + " kr." + (ANDEL_KVART[s.effektBolag] ? " Laddkostnaden räknas på varje kvarts elpris." : "") : "") +
        (s.effektBolag === "eon" ? " E.ON har olika pris i olika delar av landet, så kontrollera mot elräkningen." : "") +
        (s.effektBolag === "nacka" ? " Den högre nätavgiften, vardagar kl.\u00a06–22 november–mars, lägger vi till själva." : "") + " Ändras när du byter nätbolag. Skriv in ditt eget från elräkningen om det skiljer sig."
      : "Uppskattat för 2026 och 2027: ca " + (s.area === "SE1" ? 45 - NORRSKATT : 45) + " öre energiskatt" + (s.area === "SE1" ? " (lägre i norr)" : "") + ", 26 öre nätavgift och 9 öre påslag, inkl. moms." +
        " Byt till ditt eget från elräkningen, utan fasta månadsavgifter och effektavgift.";
    if (!egetBelopp) feesVal(s, nat);
    if (egetBelopp && s.effekt && s.effektBolag === "nacka" && !felOmrade(s)) $("fees-hint").textContent += " Räkna med Nacka Energis låga nätavgift här. Den högre, vardagar kl.\u00a06–22 november–mars, lägger vi till själva.";

    if (!s.area) {
      $("results").hidden = true;
      setStatus("Välj ditt elområde, så visar vi dagens elpriser och vad laddningen kostar.");
      return;
    }
    matSteg("1-elomrade");
    if (!currentSlots) return;
    var data = currentSlots;
    var now = Date.now();
    var slots = data.slots;
    arrangeCards(s.contract !== "hour");
    loadMonthFile();
    renderMonths(s, data);
    animating = animateNext;
    animateNext = false;
    if (animating) playEnter();

    if (noCar) {
      // Utan bil visas bara dagens priser, diagrammet och billigaste laddtiden.
      setStatus("");
      $("results").hidden = false;
      renderStats(slots, s, data);
      var win = bestWindow(slots, s, now);
      var wide = win && cheapSpan(slots, { vat: s.vat, fees: 0, power: 1 }, now, { cost: win.sum, start: win.start, end: win.end }, 4, null);
      renderChart(slots, s, now, win, data, wide);
      renderBestWindow(win, data, now, wide);
      return;
    }

    if (s.to <= s.from) {
      $("results").hidden = true;
      setStatus("Ladda till måste vara högre än Batteri nu för att räkna ut laddningen.");
      return;
    }
    if (!s.battery) {
      $("results").hidden = true;
      setStatus("Ange bilens batteristorlek i kWh för att räkna ut laddningen.");
      return;
    }
    if (s.fullt) {
      $("results").hidden = true;
      setStatus(fulltText(s) + " Kontrollera huvudsäkringen och uppvärmningen i inställningarna.");
      return;
    }
    if (s.powerDc && s.powerSel === "custom" && findCar(s.car) && !findCar(s.car).dc) {
      // Bilen går inte att ladda där: ingen uträkning förrän besökaren själv väljer växelström.
      $("results").hidden = true;
      var byt = document.createElement("button"), rad = utanDc(findCar(s.car)) + " ";
      if ($("status").firstChild && $("status").firstChild.nodeValue === rad) return;
      byt.type = "button"; byt.className = "link-btn"; byt.textContent = "Räkna med växelström i stället";
      byt.addEventListener("click", function () {
        $("power-dc").checked = false;
        $("power-dc").dispatchEvent(new Event("input", { bubbles: true }));
        $("power-dc").dispatchEvent(new Event("change", { bubbles: true }));
      });
      setStatus(rad);
      $("status").append(byt);
      return;
    }
    setStatus("");
    $("results").hidden = false;
    matSteg("2-svar");

    var batteryEnergy = s.battery * (s.to - s.from) / 100;
    var energy = batteryEnergy / lossFactor(s);
    var chargeHours = energy / s.power;

    var current = slots.filter(function (sl) {
      return sl.start.getTime() <= now && sl.end.getTime() > now;
    })[0];

    var ready = readyDeadline(now, s.ready, function (t) { return startFor(t, energy, s); });
    // Hinner laddningen inte bli klar ens om den startar nu: inget att välja mellan, ladda nu.
    var deadline = ready && !ready.tooLate ? ready.at : null;
    medEffekt(s, data.today, energy);
    var nowRun = simulate(slots, now, energy, s);
    var best = cheapestRun(slots, s, now, energy, nowRun, deadline, !!(ready && ready.tooLate));

    if (best || nowRun) chargeHours = ((best || nowRun).end - (best || nowRun).start) / 3.6e6; // samma tid som i förslaget
    if ($("batt-sum").lastChild && $("batt-sum").childElementCount > 1) $("batt-sum").lastChild.textContent = duration(chargeHours); // samma tid som i förslaget
    var span = ready && ready.tooLate ? null : cheapSpan(slots, s, now, best, energy, deadline);

    var info = num(energy) + "\u00a0kWh från elnätet · ca " + duration(chargeHours) + " med " + num(s.power) + "\u00a0kW" +
      (s.power < s.utanSakring - .05 ? " (huvudsäkringen på " + s.effektSakring + "\u00a0A sätter gränsen)" : s.power < s.powerRaw - .05 ? (s.dcActive ? " i snitt" : " (bilen klarar inte mer)") : "");

    var klartid = klartidText(slots, s, now, energy, nowRun, best, ready, data.today);
    renderKlartid(s, klartid, ready);

    // Morgondagens priser saknas (före ca kl. 13): nattens priser är okända, så förslaget gäller bara
    // det som syns hittills. Inte när klartiden ligger inom de priser som redan syns – då spelar natten ingen roll.
    var lastEnd = slots.length ? slots[slots.length - 1].end.getTime() : 0;
    var unsure = !data.hasTomorrow && !(ready && (ready.tooLate || ready.at.getTime() <= lastEnd));
    $("now-title").textContent = "Ladda nu";
    $("best-title").textContent = unsure ? "Billigast resten av dagen" : "Billigast idag/i natt";
    setSingle(false);
    renderTwo(s, data, slots, now);
    if (s.contract === "hour") renderDelar(s, energy, { best: best, now: nowRun });
    // Med fast pris eller månadspris är det bara nätavgiften som skiljer tiderna åt.
    var lika = s.contract === "hour" ? null : Object.assign({}, s, { jamnt: true });
    var likaRun = lika && cheapestRun(slots, lika, now, energy, simulate(slots, now, energy, lika), deadline, !!(ready && ready.tooLate));
    renderEffekt(lika || s, data, slots, now, energy, lika ? likaRun : best, ready, unsure);
    if (s.contract !== "hour") {
      renderContract(s, data, slots, now, energy, best, info, span, nowRun, likaRun);
      return;
    }
    renderLevel(current, slots, now, nowRun, best);
    // Rubriken följer förslaget: ligger billigaste starten imorgon dag/kväll står det imorgon.
    if (best && best.start.getTime() > now + 1000 && dayWord(best.start, data.today) === "imorgon") {
      $("best-title").textContent = "Billigast imorgon";
    }

    if (nowRun) {
      setVal($("cost-now"), nowRun.cost, kr);
      // Snittet av elpriset under hela laddningen (det kostnaden räknas på), inte bara priset just nu.
      $("cost-now-sub").textContent = "Klar " + endAt(nowRun.end, new Date(now), data.today) + " · elpris i snitt " + ore((nowRun.cost - nowRun.extra) / energy - s.fees / 100) + "/kWh";
    } else if (current) {
      $("cost-now").removeAttribute("data-v");
      $("cost-now").textContent = "ca " + kr(energy * effectivePrice(current.spot, s));
      $("cost-now-sub").textContent = "Uppskattat med nuvarande pris " +
        ore(effectivePrice(current.spot, s)) + "/kWh inkl. nätavgift m.m.";
    } else {
      $("cost-now").removeAttribute("data-v");
      $("cost-now").textContent = "–";
      $("cost-now-sub").textContent = "Inget pris för just nu";
    }

    if (s.fees) {
      feesNote("Kostnaden räknas på elpriset" + (s.vat ? " inkl. moms" : "") + " plus " + num(s.fees, 1) +
        avgiftText() + " Se din elräkning och ", "ändra beloppet här", ". Har ditt nätbolag tidstariff kan den billigaste tiden bli en annan.");
    } else {
      feesNote("Kostnaden gäller bara själva elpriset (spotpris" + (s.vat ? " inkl. moms" : "") +
        "). Nätavgift, energiskatt och elhandlarens påslag tillkommer – ", "lägg in dem här", " för att se hela kostnaden.");
    }
    var rows = [], big = null; // rows: de grå raderna under rådet
    if (best) {
      var startTxt = best.start.getTime() <= now + 1000 ? "nu" : hm(best.start);
      setVal($("cost-best"), best.cost, kr);
      setPerMil("best-mil", best.cost / energy, s);
      // Billigaste laddtiden på en egen grön rad. Hinner bilen inte klart till klartiden är det ingen billigaste tid, bara när den blir klar.
      var tooLate = !!(ready && ready.tooLate);
      $("best-time").hidden = tooLate;
      $("best-time").textContent = "Ladda " + (startTxt === "nu" ? "nu, klar " + endAt(best.end, best.start, data.today) :
        dayWord(best.start, data.today) + " kl. " + passText(best, data.today));
      $("cost-best-sub").textContent = tooLate ? "Klar " + endAt(best.end, best.start, data.today) : "";
      // Finns det gott om billig tid visas hela den, och den allra billigaste tiden under.
      var spanNow = span && span.start.getTime() <= now + 1000;
      if (span && startTxt === "nu") {
        $("cost-best-sub").textContent = "Du kan också börja senare, senast " + clockAt(span.latest, new Date(now), data.today) + ". Det blir högst " + extraKr(span) + " dyrare.";
      } else if (span) {
        // Starten och sluttiden sägs var för sig, så att sluttiden inte läses som sista starttid.
        $("best-time").textContent = spanNow ? "Börja ladda senast " + clockAt(span.latest, new Date(now), data.today) : "Ladda " + spanText(span, now, data.today);
        $("cost-best-sub").textContent = (spanNow ? "" : "Börja senast " + clockAt(span.latest, span.start, data.today) + ". ") + "Laddningen tar ca " + duration(chargeHours) +
          (spanNow ? " och är klar senast " + clockAt(span.end, new Date(now), data.today) : "") + ". Allra billigast kl.\u00a0" + passText(best, data.today) +
          ", annars högst " + extraKr(span) + " dyrare.";
      }

      // Effektavgiften kan väga tyngre än elpriset: säg vad den gör när det påverkar rådet.
      var vantaAvgift = nowRun && best.start.getTime() > now + 1000 ? Math.round(nowRun.avgift - best.avgift) : 0;
      if (vantaAvgift >= 1 && nowRun.cost - best.cost < Math.max(.005, nowRun.cost * .05)) {
        big = leadLine("Vänta så kan effektavgiften bli ca " + krHel(vantaAvgift) + " lägre per månad.");
        rows.push((nowRun.cost - best.cost > .005 ? "Själva laddningen blir " + kr(nowRun.cost - best.cost) + " billigare. " : "") + villkor(effektPris(s, data.today), s));
      } else if (nowRun && nowRun.cost - best.cost > 0.005 && best.start.getTime() > now + 1000) {
        var save = nowRun.cost - best.cost;
        var pct = nowRun.cost > 0 ? Math.round(save / nowRun.cost * 100) : null;
        var b2, saveTxt = kr(save) + (pct !== null && pct > 0 && pct <= 100 ? " (" + pct + " %)" : "");
        // Ett säkert och tydligt råd visas stort, som en rubrik. Annars är besparingen en rad bland de andra.
        if (!unsure && !(ready && ready.tooLate) && pct !== null && pct >= 5 && !spanNow) {
          b2 = document.createElement("strong");
          b2.textContent = saveTxt;
          big = bigLine("Vänta så sparar du ", b2, ".");
        } else {
          b2 = document.createElement("strong");
          b2.textContent = saveTxt;
          big = leadLine(spanNow || (pct !== null && pct < 5) ? "Vänta så sparar du bara " : "Vänta så sparar du ", b2, ".");
        }
      } else {
        // Billigast att ladda direkt: ett kort i stället för två med samma belopp.
        setSingle(true);
        $("best-title").textContent = ready && ready.tooLate ? "Ladda nu – snabbast klar" : unsure ? "Billigast resten av dagen" : "Ladda nu";
        $("best-level").hidden = !!(ready && ready.tooLate) || unsure;
        // Det finns inget att vinna på att vänta: säg i stället vad det kostar att ladda när elen är som dyrast.
        var dyrast = s.jamnt || tooLate ? null : dyrasteStart(slots, s, now, energy);
        if (dyrast && dyrast.cost - best.cost >= 5 && dyrast.cost >= best.cost * 1.1) {
          b2 = document.createElement("strong");
          b2.textContent = krHel(dyrast.cost - best.cost);
          big = leadLine("Ca ", b2, " billigare än att börja ladda " + dayWord(dyrast.start, data.today) + " kl.\u00a0" + hm(dyrast.start) + ", när det är som dyrast.");
        }
      }
      if (s.avgift && !tooLate) {
        var utan = cheapestRun(slots, Object.assign({}, s, { avgift: null }), now, energy, simulate(slots, now, energy, Object.assign({}, s, { avgift: null })), deadline, false);
        var merAvgift = utan && Math.round(s.avgift([[utan.start.getTime(), utan.end.getTime(), kwTopp(s)]]) - best.avgift);
        if (utan && best.cost - utan.cost > .05 && merAvgift >= 1) {
          rows.push("Elen är " + kr(best.cost - utan.cost) + " billigare " + (utan.start.getTime() <= now + 1000 ? "nu" : dayWord(utan.start, data.today) + " kl. " + hm(utan.start)) +
            ", men då ökar effektavgiften med ca " + krHel(merAvgift) + " i månaden.");
        } else if (vantaAvgift >= 1 && big && big.className === "summary-big") {
          rows.push("Effektavgiften blir också ca " + krHel(vantaAvgift) + " lägre i månaden än om du laddar nu. " + villkor(effektPris(s, data.today), s));
        }
      }
      // Klartid: när laddningen senast måste starta, eller att den inte hinner.
      if (ready && ready.tooLate) {
        big = leadLine("Hinner inte bli klar till " + readyDay(ready.at, data.today) + " kl. " + s.ready + ".");
        if (nowRun) rows.push("Startar du nu är bilen klar " + endAt(nowRun.end, new Date(now), data.today) + ".");
      } else if (ready) {
        rows.push("Starta senast " + dayWord(ready.latest, data.today) + " kl. " + hm(ready.latest) +
          " för att bilen ska vara klar " + readyDay(ready.at, data.today) + " kl. " + s.ready + ".");
        if (klartid) rows.unshift(klartid);
      }
      // Nattens priser saknas: säg det först, så att förslaget inte läses som säkert.
      // Okt–feb var natten billigare än dagens bästa tid ca 3 dagar av 4; mars–sep oftast mitt på dagen.
      if (unsure) {
        var month = Number(data.today.slice(5, 7)), avg = s.avgift && effektPris(s, data.today);
        var nattAvgift = avg ? Math.round(best.avgift - effektOkning(avg, [{ power: s.power, hours: energy / s.power, kw: kwFor(s) }], 22, s.pass)) : 0;
        rows.unshift("Nattens priser kommer " + (hourOf(new Date(now)) < 13 ? "runt kl.\u00a013" : "snart") + ". " +
          (nattAvgift >= 1 ? "Laddar du från kl.\u00a022 blir effektavgiften ca " + krHel(nattAvgift) + " lägre i månaden." :
            month >= 3 && month <= 9 ? "Så här års är det ofta billigast mitt på dagen." : "På vintern är natten oftast billigare."));
      }
    } else {
      $("best-time").hidden = $("best-mil").hidden = true;
      $("cost-best").removeAttribute("data-v");
      $("cost-best").textContent = "–";
      $("cost-best-sub").textContent = data.hasTomorrow ? "Längre än tillgängliga elpriser" : "Morgondagens priser saknas ännu";
      // Inget säkert förslag: visa bara den uppskattade kostnaden, inte ett tomt streck överst.
      $("best-card").hidden = true;
      $("now-card").parentNode.classList.add("single");
      big = leadLine("Laddningen hinner inte klart inom de elpriser som finns.");
      rows.push("Den tar ca " + duration(chargeHours) + ", och priserna sträcker sig till " + (slots.length ? endAt(slots[slots.length - 1].end, new Date(now), data.today).replace("kl. 00:00", "midnatt") : "idag") + "." +
        (data.hasTomorrow ? "" : " Morgondagens priser kommer vanligtvis runt kl.\u00a013."));
    }

    if (felOmrade(s)) rows.unshift(felOmrade(s));
    renderFacts(big, rows.concat(info + ". " + basisText(s)));
    updateShare(s, best || nowRun, data, now, nowRun, unsure || !!(ready && ready.tooLate));

    renderStats(slots, s, data);
    renderChart(slots, s, now, best, data, span);
    $("chart-best").hidden = true;
    renderCompare(slots, s, best, energy, data);
  }

  // Vad beräkningen bygger på, som en diskret rad.
  function basisText(s) {
    var parts = [num(s.from) + "–" + num(s.to) + "\u00a0%"];
    if (s.losses) parts.push("laddförluster");
    if (s.winter) parts.push(winterOf(s).text.replace(" ", "\u00a0"));
    if (s.fees) parts.push(num(s.fees, 1) + "\u00a0öre/kWh i\u00a0avgifter");
    if (!s.vat) parts.push("elpris exkl.\u00a0moms");
    return "Räknat på " + (parts.length > 1 ? parts.slice(0, -1).join(", ") + " och " : "") + parts[parts.length - 1] + ".";
  }

  // Kostnad per mil för just den här laddningen (kr per kWh från nätet × bilens förbrukning), som i "Vad kostar en mil?".
  function milCost(perKwh, s) {
    return perKwh == null || !s.kwhPerMil ? null : perKwh * s.kwhPerMil * useFactor(s) / lossFactor(s);
  }
  function setPerMil(id, perKwh, s) {
    var el = $(id), v = milCost(perKwh, s);
    el.hidden = v == null || !isFinite(v);
    el.textContent = el.hidden ? "" : "ca " + kr2(v) + " per mil";
  }

  // Kostnaden uppdelad: elpris, energiskatt, nätavgift och påslag. Delarna är inkl. moms och summerar till beloppet ovanför.
  // Förlusterna och momsen ingår redan i delarna och står därför för sig, så att inget räknas två gånger.
  var delVal = "best", delar = null;
  function renderDelar(s, energy, pass) {
    delar = { s: s, energy: energy, pass: pass };
    var kort = $("del-card"), b = pass.best, n = pass.now;
    if (!kort) return;
    kort.hidden = !b && !n;
    if (kort.hidden) return;
    var bada = b && n && Math.abs(n.cost - b.cost) > .005, val = bada && delVal === "now" ? n : b || n;
    $("del-val").hidden = !bada;
    var hela = function (v) { return Math.round(v * 100); };
    var a = valdNatAvgift(), egen = feesEgen && !s.feesFel && !(a && Math.abs(a.summa - s.fees) < .05), rader = [], total = hela(val.cost), extra = val.extra || 0;
    if (egen) { if (s.fees || extra) rader.push(["Nätavgift, skatt och påslag", hela(energy * s.fees / 100 + extra), "nat"]); }
    else {
      var skatt = a ? a.skatt : 45 - (s.area === "SE1" ? NORRSKATT : 0);
      rader.push(["Energiskatt", hela(energy * skatt / 100), "skatt"], ["Nätavgift" + (a ? "" : ", uppskattad"), hela(energy * (s.fees - skatt - PASLAG) / 100 + extra), "nat"], ["Påslag, uppskattat", hela(energy * PASLAG / 100), "pa"]);
    }
    // Elpriset är resten, så att raderna alltid summerar till exakt det belopp som visas.
    rader.unshift([s.contract === "hour" ? "Elpris" : s.contract === "fixed" ? "Ditt fasta elpris" : "Månadens elpris", total - rader.reduce(function (x, r) { return x + r[1]; }, 0), "el"]);
    var plus = rader.reduce(function (x, r) { return x + Math.max(0, r[1]); }, 0) || 1, bar = $("del-bar"), lista = $("del-rader");
    var skriv = function (r, klass) {
      var li = document.createElement("li"), i = document.createElement("i"), t = document.createElement("span"), v = document.createElement("b");
      i.className = klass; t.textContent = r[0]; v.textContent = kr2(r[1] / 100); li.append(i, t, v);
      return li;
    };
    bar.textContent = ""; lista.textContent = "";
    rader.forEach(function (r) {
      if (r[1] > 0) { var d = document.createElement("i"); d.className = "del-" + r[2]; d.style.flexGrow = r[1] / plus; bar.append(d); }
      lista.append(skriv(r, "del-" + r[2]));
    });
    var sum = skriv(["Totalt", total], ""); sum.className = "del-sum"; lista.append(sum);
    var not = [];
    not.push(s.vat || s.contract === "fixed" ? "Momsen ingår i alla delar, ca " + kr(val.cost * .2) + "." : "Elpriset är utan moms, som du har valt. I avgifterna ingår momsen.");
    if (s.losses) not.push("Av de " + num(energy) + "\u00a0kWh som du betalar för blir ca " + num(energy * (1 - lossFactor(s))) + "\u00a0kWh laddförluster. De kostar ca " + kr(val.cost * (1 - lossFactor(s))) + " och ingår också.");
    if (s.contract === "fixed") not.push("Ingår påslaget redan i ditt fasta pris drar du av det under Elavtal och elnät.");
    $("del-not").textContent = not.join(" ");
  }
  if ($("del-val")) $("del-val").addEventListener("change", function (e) { delVal = e.target.value; if (delar) renderDelar(delar.s, delar.energy, delar.pass); });

  // Under priserna: rådet som en tydlig mening och resten som lugna, grå rader.
  function renderFacts(big, rows) {
    var out = $("summary");
    out.textContent = "";
    if (big) out.append(big);
    rows.forEach(function (t) {
      var row = document.createElement("span");
      row.className = "summary-row";
      row.textContent = t;
      out.append(row);
    });
  }

  function setSingle(on) {
    $("now-card").hidden = on;
    $("best-card").hidden = false;
    $("now-card").parentNode.classList.toggle("single", on);
    // Märket "Billigast just nu" visas bara när ett ensamt kort säger att det är billigast att ladda nu.
    if (!on) $("best-level").hidden = true;
  }

  // Med månads- eller fastprisavtal flyttas jämförelsen av elavtal upp direkt efter grafen.
  function arrangeCards(contract) {
    var cmp = $("compare-card"), chart = $("chart-card"), month = $("month-card");
    // Överst i resultatet står det som gäller besökaren: billigaste laddningen, eller kostnaden med det egna avtalet.
    var first = $(contract ? "now-card" : "best-card"), second = $(contract ? "best-card" : "now-card");
    if (first.nextElementSibling !== second) first.parentNode.insertBefore(first, second);
    if (contract) $("best-time").hidden = $("best-mil").hidden = true; else $("now-mil").hidden = true;
    if (contract) {
      // Med månads- eller fast pris: jämförelsen direkt efter grafen.
      if (chart.nextElementSibling !== cmp) chart.after(cmp);
    } else if (month.nextElementSibling !== cmp) {
      month.after(cmp);
    }
    $("compare-tip").hidden = !contract;
  }

  // Elpriset per månad, de senaste 12 månaderna (snitt av dygnens spotpris). För fast pris visas
  // avtalets pris som en linje.
  var MON_SHORT = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  function renderMonths(s, data) {
    var card = $("month-card");
    var arr = monthFile && monthFile[s.area];
    // Visas för månadspris och fast pris – för kvartspris blir det dubbel information.
    if (s.contract === "hour" || !arr || !monthFile.start) { card.hidden = true; return; }
    var vatF = s.vat ? 1.25 : 1;
    var d0 = Date.UTC(+monthFile.start.slice(0, 4), +monthFile.start.slice(5, 7) - 1, +monthFile.start.slice(8, 10));
    var y = +data.today.slice(0, 4), m = +data.today.slice(5, 7) - 1;
    var months = [];
    for (var k = 11; k >= 0; k--) {
      var yy = y, mm = m - k;
      while (mm < 0) { mm += 12; yy--; }
      var v = null;
      if (k === 0) {
        var cur = monthAvgSpot(s.area, data);
        v = cur ? cur.spot * 100 : null;
      } else {
        var a = Math.round((Date.UTC(yy, mm, 1) - d0) / 864e5), b = Math.round((Date.UTC(yy, mm + 1, 1) - d0) / 864e5);
        var sum = 0, n = 0;
        for (var i = Math.max(a, 0); i < b && i < arr.length; i++) if (typeof arr[i] === "number") { sum += arr[i]; n++; }
        v = n >= 20 ? sum / n : null;
      }
      months.push({ y: yy, m: mm, ore: v == null ? null : v * vatF, now: k === 0 });
    }
    var shown = months.filter(function (x) { return x.ore != null; });
    if (shown.length < 2) { card.hidden = true; return; }
    card.hidden = false;
    var fixed = s.contract === "fixed" && s.contractFixed != null ? s.contractFixed / (s.vat ? 1 : 1.25) : null;
    var max = Math.max.apply(null, shown.map(function (x) { return x.ore; }).concat([fixed || 0, 1]));
    var unit = s.vat ? " inkl. moms" : " exkl. moms";
    $("month-hint").textContent = "Snittpriset i " + s.area + " de senaste 12 månaderna, öre/kWh" + unit + ". " +
      cap(MONTHS[m]) + " gäller hittills i månaden." + (fixed != null ? " Streckad linje: ditt fasta pris, " + Math.round(fixed) + " öre." : "");
    var box = $("month-bars");
    box.innerHTML = "";
    box.setAttribute("role", "list");
    months.forEach(function (x) {
      var col = document.createElement("div");
      col.className = "mb" + (x.now ? " mb-now" : "");
      col.setAttribute("role", "listitem");
      var val = document.createElement("b");
      val.textContent = x.ore == null ? "–" : Math.round(x.ore);
      var bar = document.createElement("i");
      bar.style.height = x.ore == null ? "0" : "calc(var(--mb-h) * " + Math.max(.02, x.ore / max).toFixed(4) + ")";
      var lab = document.createElement("span");
      lab.textContent = MON_SHORT[x.m];
      var sr = document.createElement("span");
      sr.className = "visually-hidden";
      sr.textContent = MONTHS[x.m] + " " + x.y + (x.now ? " hittills" : "") + ": " + (x.ore == null ? "uppgift saknas" : Math.round(x.ore) + " öre/kWh");
      col.append(val, bar, lab, sr);
      val.setAttribute("aria-hidden", "true");
      lab.setAttribute("aria-hidden", "true");
      box.appendChild(col);
    });
    if (fixed != null) {
      var line = document.createElement("div");
      line.className = "mb-fixed";
      line.style.bottom = "calc(" + (fixed / max) + " * var(--mb-h) + var(--mb-lab))";
      line.setAttribute("aria-hidden", "true");
      box.appendChild(line);
    }
    // Med fast pris: har det fasta priset lönat sig? Med månadspris säger staplarna allt.
    var out = $("month-summary");
    out.textContent = "";
    out.hidden = fixed == null;
    if (fixed != null) {
      var cheaper = shown.filter(function (x) { return fixed < x.ore; }).length;
      var b = document.createElement("strong");
      b.textContent = cheaper + " av " + shown.length + " månader";
      out.append("Ditt fasta pris var lägre än månadens snittpris i ", b, ". Påslag och avgifter är inte medräknade.");
    }
  }
  function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }

  function renderContractNote(s) {
    $("contract-fixed-field").hidden = s.contract !== "fixed";
    var note = $("contract-note");
    if (s.contract === "hour") {
      note.textContent = "Priset ändras varje kvart. Kalkylatorn visar när det är billigast att ladda.";
    } else if (s.contract === "fixed") {
      note.textContent = "Skriv in elpriset per kWh i ditt avtal, inkl. moms. Ingår elhandlarens påslag redan i priset, dra då av det från priset (ca 9 öre om du inte har ändrat beloppet nedan), så att det inte räknas två gånger.";
    } else {
      loadMonthFile();
      var m = monthAvgSpot(s.area, currentSlots);
      var mon = currentSlots ? MONTHS[+currentSlots.today.slice(5, 7) - 1] : "";
      note.textContent = m
        ? "Snitt i " + s.area + " hittills i " + mon + ": " + ore(m.spot * (s.vat ? 1.25 : 1)) + "/kWh" + (s.vat ? " inkl. moms" : " exkl. moms") +
          ". Elbolagen viktar snittet efter när el används, så ditt pris kan skilja några öre."
        : (monthFile && monthFile.failed ? "Månadens snitt kunde inte hämtas just nu." : "Hämtar månadens snittpris …");
    }
  }

  // Texten under "Så räknas kostnaden", med en genväg till fältet för nätavgift, skatt och påslag.
  function feesNote(before, link, after, target) {
    var el = $("fees-note");
    if (el.textContent === before + link + after) return; // behåll knappen (och fokus) när inget ändrats
    var b = document.createElement("button");
    b.type = "button";
    b.className = "link-btn";
    b.setAttribute("data-goto", target || "fees");
    b.textContent = link;
    el.textContent = "";
    el.append(before, b, after);
  }

  // Månads- eller fastprisavtal: samma pris dygnet runt. Visar kostnaden och vad samma laddning
  // hade kostat med kvartspris vid det billigaste tillfället.
  // Högre överföring på dagen (Nacka) när elpriset är detsamma dygnet runt. kostnad: laddningen utan den.
  // run: tiden som beloppet gäller, den som är billigast för nätavgiften och hinner till klartiden.
  function hogText(s, today, kostnad, nu, run) {
    var h = s.hogTid, m = Number(today.slice(5, 7)), hog = h && (m <= 3 || m >= 11);
    if (!hog && !s.natAndel) return "";
    var direkt = run && run.start.getTime() <= Date.now() + 1000;
    return (hog ? " Vardagar kl.\u00a0" + h[1] + "–" + h[2] + " tar " + EFFEKT[s.effektBolag].namn + " ca " + Math.round(h[0] * 100) + "\u00a0öre mer per kWh för överföringen." : " Nätavgiften följer elpriset kvart för kvart.") +
      (run ? " Beloppet gäller om du laddar " + (direkt ? "nu, klart " + endAt(run.end, run.start, today) : dayWord(run.start, today) + " kl.\u00a0" + passText(run, today)) + "." + (hog && run.extra > .005 ? " Den högre överföringen ingår då med " + kr(run.extra) + "." : "") : "") +
      (nu && !direkt && Math.abs(nu.extra - (run ? run.extra : 0)) > .005 ? " Laddar du nu kostar det " + kr(kostnad + nu.extra) + "." : "");
  }
  // Huset tar hela huvudsäkringen, även på natten.
  function fulltText(s) {
    return "Huvudsäkringen på " + s.effektSakring + "\u00a0A klarar ca " + num(sakringKw(s.effektSakring)) + "\u00a0kW. Huset" + (varmeEffekt(s) ? " och värmen" : "") + " räknas till " + num(husProfil(s).natt) +
      "\u00a0kW även på natten, så det blir ingen effekt över till bilen.";
  }
  function renderContract(s, data, slots, now, energy, best, info, span, nowRun, run) {
    var name = s.contract === "fixed" ? "fast pris" : "månadspris";
    var price = contractPrice(s, data);
    $("now-level").hidden = true;
    $("now-title").textContent = s.contract === "fixed" ? "Med ditt fasta pris" : "Med ditt månadspris";
    var big = null;
    renderDelar(s, energy, { best: price == null ? null : { cost: energy * price + (run ? run.extra : 0), extra: run ? run.extra : 0 } });
    var extra = run ? run.extra : 0; // Nackas högre överföring på dagen och Växjös del av elpriset, för den tid som går att välja
    setPerMil("now-mil", price == null ? null : price + extra / energy, s);
    if (price == null) {
      $("cost-now").removeAttribute("data-v");
      $("cost-now").textContent = "–";
      $("cost-now-sub").textContent = s.contract === "fixed" ? "Fyll i ditt elpris under Elavtal" : "Hämtar månadens snittpris …";
    } else {
      var cost = energy * price + extra;
      setVal($("cost-now"), cost, kr);
      $("cost-now-sub").textContent = "Ca " + ore(cost / energy) + "/kWh inkl. nätavgift m.m. · samma elpris dygnet runt" + (s.avgift ? ", men tiden kan påverka effektavgiften" : "") + hogText(s, data.today, energy * price, nowRun, run).replace(/^(.)/, ".$1");
      if (best) {
        var diff = cost - best.cost;
        var b = document.createElement("strong");
        b.textContent = kr(Math.abs(diff)) + (diff >= 0 ? " mindre" : " mer");
        big = leadLine("Med kvartspris hade laddningen kostat ", b, ".");
      }
    }
    if (s.contract === "fixed") {
      feesNote("Kostnaden räknas på ditt fasta elpris plus " + num(s.fees, 1) + avgiftText() + " Ingår påslaget redan i ditt fasta pris, ",
        "dra av det från priset här", ".", "contract-fixed");
    } else {
      feesNote("Kostnaden räknas på månadens snittpris hittills" + (s.vat ? " inkl. moms" : "") + " plus " + num(s.fees, 1) +
        avgiftText() + " Se din elräkning och ", "ändra beloppet här", ". Det slutliga månadspriset blir klart när månaden är slut.");
    }
    $("best-title").textContent = "Med kvartspris";
    if (best) {
      setVal($("cost-best"), best.cost, kr);
      $("cost-best-sub").textContent = "Om du laddar " + (best.start.getTime() <= now + 1000 ? "nu" : dayWord(best.start, data.today) + " kl. " + hm(best.start)) +
        " · klar " + endAt(best.end, best.start, data.today) +
        (span ? ". Nästan lika billigt om du börjar senast " + clockAt(span.latest, new Date(now), data.today) + "." : "");
    } else {
      $("cost-best").removeAttribute("data-v");
      $("cost-best").textContent = "–";
      $("cost-best-sub").textContent = data.hasTomorrow ? "Längre än tillgängliga elpriser" : "Morgondagens priser saknas ännu";
    }
    renderFacts(big, [info + ". " + basisText(s)]);
    updateShare(s, price == null ? null : { cost: energy * price + extra, contract: name, nar: run && (s.hogTid || s.natAndel) && run.start.getTime() > now + 1000 ? run : null }, data, now);
    renderStats(slots, s, data);
    renderChart(slots, s, now, best, data, span);
    $("chart-best").hidden = true;
    renderCompare(slots, s, best, energy, data);
  }

  // Delning av resultatet: Dela (mobilens delningsmeny), WhatsApp, Facebook, e-post och kopiera.
  var share = { text: "", url: "https://www.elladda.nu/", page: "https://www.elladda.nu/" };
  // "i natt 27 december kl. 02:00 i SE3": den som får texten läser den kanske en annan dag och i ett annat område.
  function shareWhen(d, today, area) {
    var w = dayWord(d, today);
    return (/^\d/.test(w) ? "" : w + " ") + d.toLocaleDateString("sv-SE", { timeZone: TZ, day: "numeric", month: "long" }) + " kl. " + hm(d) + (area ? " i " + area : "");
  }
  // Valen som påverkar resultatet ligger efter # i länken: de skickas aldrig till servern och hamnar inte i statistiken.
  var SHARE_KEYS = { omr: "area", bil: "car", ar: "carYear", kwh: "customBattery", fran: "from", till: "to", kw: "powerSel", egen: "powerCustom", ver: "powerVer", dc: "powerDc",
    avtal: "contract", fast: "contractFixedRaw", avg: "feesRaw", forl: "losses", vinter: "winter", niva: "winterLevel", klar: "ready",
    nat: "effektBolag", kwpris: "effektEgenRaw", sakr: "effektSakring", hus: "effektHus", varme: "varme", varmekw: "varmeKw", mil: "milPerMonth" };
  function shareLink(s, car) {
    if (!car && s.car !== "custom") return "https://www.elladda.nu/";
    var skip = { ar: !s.carYear, kwh: s.car !== "custom", egen: s.powerSel !== "custom", ver: !s.powerVer, dc: s.powerSel !== "custom", fast: s.contract !== "fixed", niva: !s.winter, klar: !s.ready };
    // Effektavgiften, huvudsäkringen och körsträckan (som avgiften delas på) följer med när de påverkar resultatet.
    var egen = s.effektBolag === "annat", med = s.effekt && (EFFEKT[s.effektBolag] || egen);
    skip.nat = !med; skip.kwpris = !med || !egen || s.effektEgen == null; skip.sakr = !s.effektSakring; skip.hus = !med || !s.effektHus; skip.varme = skip.sakr || !s.varme; skip.varmekw = skip.varme || s.varme === "fjarr" || !s.varmeKw; skip.mil = !med;
    return "https://www.elladda.nu/#dela&" + Object.keys(SHARE_KEYS).filter(function (k) { return !skip[k]; }).map(function (k) {
      var v = s[SHARE_KEYS[k]];
      return k + "=" + encodeURIComponent(typeof v === "boolean" ? Number(v) : v);
    }).join("&");
  }
  // Fyller i valen från en delad länk. Allt kontrolleras: okända bilar, områden och orimliga tal hoppas över.
  function readShared(hash) {
    var s = {};
    hash.replace(/^#dela&/, "").split("&").forEach(function (p) {
      var i = p.indexOf("="), key = SHARE_KEYS[p.slice(0, i)], v;
      if (!key || !SHARE_KEYS.hasOwnProperty(p.slice(0, i))) return;
      try { v = decodeURIComponent(p.slice(i + 1)); } catch (e) { return; }
      s[key] = v;
    });
    return s;
  }
  function applyShared(s) {
    var tal = function (v, min, max) { v = parseFloat(String(v).replace(",", ".")); return v >= min && v <= max ? String(v) : null; };
    var set = function (id, v) { if (v != null) $(id).value = v; };
    var pick = function (name, v) {
      Array.prototype.forEach.call(form.querySelectorAll('input[name="' + name + '"]'), function (i) { if (i.value === v) i.checked = true; });
    };
    omrLast = "";
    pick("area", s.area);
    if (s.car === "custom" || findCar(s.car)) $("car").value = s.car;
    setYear(s.carYear);
    set("battery", tal(s.customBattery, 5, 250));
    set("from", tal(s.from, 0, 95)); set("to", tal(s.to, 5, 100));
    keepSocOrder(null);
    if (Array.prototype.some.call($("power").options, function (o) { return o.value === s.powerSel; })) $("power").value = s.powerSel;
    set("power-custom", tal(s.powerCustom, 0.5, 400));
    $("power-dc").checked = s.powerDc === "1";
    bilVer = findCar(s.powerVer) ? s.powerVer : "";
    pick("contract", s.contract);
    set("contract-fixed", tal(s.contractFixedRaw, 0, 1000));
    set("fees", tal(s.feesRaw, 0, 500));
    $("losses").checked = s.losses !== "0";
    $("winter").checked = s.winter === "1";
    pick("winter-level", s.winterLevel);
    setWinterTemp(s.winterLevel, 0);
    if ($("ready")) $("ready").value = /^([01]\d|2[0-3]):[0-5]\d$/.test(s.ready || "") ? s.ready : "";
    // Jämförelsen med en andra bil ingår inte i länken. Effektavgiften räknas bara om avsändaren gjorde det.
    car2 = "";
    var nat = s.effektBolag === "annat" || EFFEKT.hasOwnProperty(s.effektBolag);
    $("effekt-bolag").value = nat ? s.effektBolag : "";
    $("effekt-sakring").value = SAKRINGAR.indexOf(Number(s.effektSakring)) >= 0 ? s.effektSakring : "";
    $("varme").value = VARME.hasOwnProperty(s.varme) ? s.varme : "";
    $("varme-kw").value = tal(s.varmeKw, 0.1, 30) || "";
    if (nat) {
      $("effekt-egen").value = tal(s.effektEgenRaw, 0, 1000) || "";
      $("effekt-hus").value = tal(s.effektHus, 0.5, 50) || "";
      set("cmp-mil", tal(s.milPerMonth, 0, 2000));
    }
    var auto = valdNatAvgift();
    feesEgen = true; // avsändarens belopp får inte bytas medan förvalet för området räknas fram
    fyllAvgift();
    feesEgen = $("fees").value !== $("fees").defaultValue && !(auto && $("fees").value === String(auto.summa));
  }
  // unsure: nattens priser saknas eller klartiden hinns inte – då påstås inte att "nu" är billigast.
  function updateShare(s, run, data, now, nowRun, unsure) {
    var car = findCar(s.car);
    var name = car ? window.voltladdName(car) : "min elbil";
    var mine = car ? "min " + name : name;
    var k = function (v) { return kr(v).replace(/\u00a0/g, " "); };
    // Länken öppnar samma beräkning. Facebook tar inte med det som står efter #, så där länkas bilens sida.
    share.url = shareLink(s, car);
    // Med två bilar delas bara den första: säg det på knappen.
    $("share-native").lastChild.data = car && findCar(car2) ? "Dela bara " + window.voltladdName(car, true) : "Dela resultatet";
    share.page = car ? "https://www.elladda.nu/ladda-" + car.id : "https://www.elladda.nu/";
    var later = run && !run.contract && run.start.getTime() > now + 1000;
    var save = later && nowRun ? nowRun.cost - run.cost : 0;
    var pct = save > 0 && nowRun.cost > 0 ? Math.round(save / nowRun.cost * 100) : 0;
    if (run && run.contract) {
      share.text = "Att ladda " + mine + " kostar ca " + k(run.cost) + " med mitt " + (run.contract === "fast pris" ? "fasta pris" : run.contract) + (run.nar ? " " + shareWhen(run.nar.start, data.today, s.area) + ", klart kl. " + hm(run.nar.end) : "") +
        " ⚡ Räkna på din egen elbil, gratis på Elladda.nu:";
    } else if (later && save >= 5 && pct >= 5) {
      // Det lönar sig att vänta: visa skillnaden, det är den som väcker nyfikenhet.
      share.text = "Visste du att samma laddning kan kosta " + pct + " % mindre om du väntar? ⚡ " +
        (car ? "Min " + name : "Min elbil") + ": " + k(nowRun.cost) + " nu, " + k(run.cost) + " " +
        shareWhen(run.start, data.today, s.area) + " 🔋 Se vad din bil kostar att ladda på Elladda.nu:";
    } else if (run && !later && unsure) {
      share.text = "Att ladda " + mine + " från " + s.from + " till " + s.to + " % kostar " + k(run.cost) +
        " just nu ⚡ Se vad din bil kostar att ladda på Elladda.nu:";
    } else if (run && !later) {
      share.text = "Just nu är det billigast att ladda ⚡ " + s.from + " → " + s.to + " % i " + mine + " kostar " + k(run.cost) +
        ". Se när det är billigast för din elbil på Elladda.nu:";
    } else if (run) {
      share.text = "Att ladda " + mine + " från " + s.from + " till " + s.to + " % kostar " + k(run.cost) + " " +
        shareWhen(run.start, data.today, s.area) + " ⚡ Se vad din bil kostar att ladda på Elladda.nu:";
    } else {
      share.text = "Se när det är billigast att ladda elbilen idag och i natt ⚡ Gratis på Elladda.nu:";
    }
    var full = share.text + " " + share.url;
    $("share-wa").href = "https://wa.me/?text=" + encodeURIComponent(full);
    $("share-fb").href = "https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(share.page);
    $("share-mail").href = "mailto:?subject=" + encodeURIComponent("Laddkostnad för " + name) + "&body=" + encodeURIComponent(full);
  }
  function shareDone(msg) {
    var el = $("share-done");
    if (!el) return;
    el.textContent = msg;
    clearTimeout(shareDone.t);
    shareDone.t = setTimeout(function () { el.textContent = ""; }, 2500);
  }
  // Startsidans tre steg i besöksstatistiken, vart och ett högst en gång per sidvisning. Vad som väljs skickas inte med.
  var STEG = { "1-elomrade": "har elområde", "2-svar": "ser laddkostnaden", "3-andrat": "ändrar batteri eller klartid" }, stegKlart = {};
  function matSteg(steg) {
    if (stegKlart[steg] || document.querySelector("[data-area]")) return; // elområdessidorna har området från början
    stegKlart[steg] = true;
    var skicka = function () {
      if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: "steg-" + steg, title: "Steg " + steg[0] + ": " + STEG[steg], event: true });
    };
    // Sparade val räknas ut innan statistiken är inläst.
    if (document.readyState === "complete") skicka(); else addEventListener("load", skicka);
  }
  function countShare(kind) {
    if (window.goatcounter && window.goatcounter.count) {
      window.goatcounter.count({ path: "dela-" + kind, title: "Delning: " + kind, event: true });
    }
  }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function (res, rej) {
      var ta = document.createElement("textarea");
      ta.value = t; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy") ? res() : rej(); } catch (e) { rej(e); }
      document.body.removeChild(ta);
    });
  }
  (function initShare() {
    if (!$("share")) return;
    var nat = $("share-native");
    // En knapp: mobilens delningsmeny (har redan WhatsApp, Messenger, sms, e-post och kopiera),
    // annars fälls valen ut under knappen.
    nat.addEventListener("click", function () {
      if (navigator.share) {
        countShare("dela");
        navigator.share({ title: "Elladda.nu", text: share.text, url: share.url }).catch(function () {});
        return;
      }
      var open = $("share-more").hidden;
      $("share-more").hidden = !open;
      nat.setAttribute("aria-expanded", String(open));
    });
    $("share-wa").addEventListener("click", function () { countShare("whatsapp"); });
    $("share-fb").addEventListener("click", function () { countShare("facebook"); });
    $("share-mail").addEventListener("click", function () { countShare("epost"); });
    $("share-copy").addEventListener("click", function () {
      countShare("kopiera");
      copyText(share.text + " " + share.url).then(function () { shareDone("Kopierat!"); },
        function () { shareDone("Kunde inte kopiera"); });
    });
  })();

  // Märket vid "Ladda nu": är elpriset just nu billigt, medel eller dyrt jämfört med
  // resten av perioden? Indelat i tredjedelar.
  function renderLevel(current, slots, now, nowRun, best) {
    var el = $("now-level");
    if (!current) { el.hidden = true; return; }
    var rest = slots.filter(function (sl) { return sl.end.getTime() > now; }).map(function (sl) { return sl.spot; });
    var min = Math.min.apply(null, rest), max = Math.max.apply(null, rest);
    var lvl;
    if (max - min < 0.005 || (nowRun && best && nowRun.cost <= best.cost * 1.02)) lvl = "low";
    else if (current.spot <= min + (max - min) / 3) lvl = "low";
    else if (current.spot >= min + (max - min) * 2 / 3) lvl = "high";
    else lvl = "mid";
    // Sparar man minst 5 % på att vänta ska märket inte säga "billigt" (samma gräns som i texten).
    if (lvl === "low" && nowRun && best && nowRun.cost > 0 && (nowRun.cost - best.cost) / nowRun.cost >= 0.05) lvl = "mid";
    el.className = "level level-" + lvl;
    el.textContent = { low: "Billigt just nu", mid: "Medelpris just nu", high: "Dyrt just nu" }[lvl];
    el.hidden = false;
  }

  // Effektavgiften i kr/kW för varje timme i diagrammet, i sammanhängande delar. Samma regler som i toppOkning.
  function avgiftTider(slots, p) {
    var ut = [], max = 0;
    slots.forEach(function (sl) {
      var h = stockholmHour(sl.start), dag = stockholmDate(sl.start), q = p.nasta && dag.slice(0, 7) !== p.manad ? p.nasta : p;
      var pris = q.delar.reduce(function (sum, d) {
        var tider = q.helaDygnet ? [] : d.slice(2);
        var med = !tider.length || !(q.vardag && ledigDag(dag, q.skar)) && tider.some(function (t) { return t[0] < t[1] ? h >= t[0] && h < t[1] : h >= t[0] || h < t[1]; });
        return sum + (med ? d[q.vinter ? 0 : 1] : 0);
      }, 0);
      var sist = ut[ut.length - 1];
      max = Math.max(max, pris);
      if (sist && sist.pris === pris && sist.end.getTime() === sl.start.getTime()) sist.end = sl.end;
      else ut.push({ start: sl.start, end: sl.end, pris: pris });
    });
    return ut.filter(function (x) { return x.pris > 0; }).map(function (x) { return { start: x.start, end: x.end, level: x.pris < max ? .4 : 1 }; });
  }
  // Förklaringen under diagrammet: vad varje färg betyder. Visas när det finns mer än den billigaste tiden att förklara.
  function renderKey(s, best, span, p, fee) {
    var box = $("chart-key"), rader = [];
    var tid = function (x, y) { return "kl.\u00a0" + hm(x) + "–" + hm(y); };
    if (best) rader.push(["best", s.avgift ? "Billigast, med effektavgiften inräknad" : "Billigast", tid(best.start, shownEnd(best.end, best.start))]);
    if (best && span) rader.push(["span", "Nästan lika billigt", tid(span.start, span.end)]);
    if (p) rader.push(["fee", "Effektavgift", fee.length ? p.text.replace(/ \([^()]*\)$/, "") + (fee.some(function (f) { return f.level < 1; }) ? ". Starkare färg är högre avgift" : "") : "ingen de här dagarna"]);
    box.textContent = "";
    box.hidden = rader.length < 2;
    if (!box.hidden) rader.forEach(function (x) {
      var li = document.createElement("li"), i = document.createElement("i"), t = document.createElement("span"), b = document.createElement("b");
      i.className = "key-" + x[0];
      b.textContent = x[1];
      t.append(b, " " + x[2]);
      li.append(i, t);
      box.append(li);
    });
  }
  function renderChart(slots, s, now, best, data, span) {
    var chart = $("chart");
    var sp = spotOnly(s);
    // Hela dagen från midnatt (det som har varit tonas ned) plus morgondagen när den finns.
    var pts = slots.map(function (sl) { return { start: sl.start, end: sl.end, price: effectivePrice(sl.spot, sp) }; });
    if (!pts.length || !window.Prisgraf) { chart.textContent = ""; return; }
    var prices = pts.filter(function (p) { return p.end.getTime() > now; }).map(function (p) { return p.price; });
    var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices);
    var area = s.area, p = effektPris(s, data.today), fee = p ? avgiftTider(slots, p) : [];
    renderKey(s, best, span, p, fee);
    window.Prisgraf(chart, pts, {
      fee: fee,
      now: now,
      best: best && { start: best.start, end: shownEnd(best.end, best.start) }, // samma tider som i resultatet
      span: span, // hela tiden då det är nästan lika billigt, i ljusare grönt
      animate: chart._area !== area,
      label: "Linjediagram med elpris" + (s.vat ? " inkl. moms" : " exkl. moms") + " idag" + (data.hasTomorrow ? " och imorgon" : "") +
        ", från " + ore(min) + " till " + ore(max) + " per kWh resten av perioden." + (best ? " Tiden då det är billigast att ladda är markerad." : "") + (fee.length ? " Timmarna med effektavgift är markerade under tidsaxeln." : "")
    });
    chart._area = area;

    $("chart-note").textContent = "Öre/kWh" + (s.vat ? " inkl. moms" : " exkl. moms") + ", utan nätavgift, skatt och påslag. " + "Dra i grafen för att se priset.";
    renderStamp(data);
    renderCheapAlert(slots, now, data, s.contract, s.fees);
  }

  // När priserna hämtades, och om morgondagens priser finns ännu.
  function renderStamp(data) {
    var el = $("price-stamp");
    if (!el) return;
    el.textContent = "Hämtat kl. " + hm(new Date(data.fetched || Date.now())) + " från Elpriset just nu.se. " +
      (data.hasTomorrow ? "Morgondagens priser är med." : "Morgondagens priser kommer runt kl. 13.");
  }

  // Extremt billig el (spotpris inkl. moms under 5 öre/kWh, eller minuspris) under resten av perioden.
  var CHEAP_ORE = 5;
  function renderCheapAlert(slots, now, data, contract, fees) {
    var box = $("cheap-alert");
    if (!box) return;
    var ore = function (sl) { return sl.spot * 125; }; // öre/kWh inkl. moms
    var run = null;
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      if (sl.end.getTime() <= now) continue;
      if (ore(sl) <= CHEAP_ORE) {
        if (!run) run = { start: sl.start, end: sl.end, min: ore(sl), max: ore(sl) };
        else if (sl.start.getTime() === run.end.getTime()) { run.end = sl.end; run.min = Math.min(run.min, ore(sl)); run.max = Math.max(run.max, ore(sl)); }
        else break;
      } else if (run) break;
    }
    if (!run) { box.hidden = true; return; }
    // Minuspris och nästan noll hålls isär: först tiden under noll, sedan resten av perioden under 5 öre.
    var neg = null, hela = run;
    slots.some(function (sl) {
      if (sl.end.getTime() <= now || sl.start < run.start) return false;
      if (sl.start >= run.end || ore(sl) >= 0) return !!neg;
      neg = { start: neg ? neg.start : sl.start, end: sl.end, min: neg ? Math.min(neg.min, ore(sl)) : ore(sl) };
      return false;
    });
    if (neg) run = neg;
    var minut = new Date(Math.floor(now / 6e4) * 6e4); // utan sekunder, annars blir kl. 16.00 till 15.59
    var nar = function (r) {
      return r.start.getTime() <= now ? "just nu och fram till " + endAt(r.end, minut, data.today) :
        dayWord(r.start, data.today) + " kl. " + hm(r.start) + (/^kl/.test(endAt(r.end, r.start, data.today)) ? "\u2060–\u2060" + hm(r.end) :
          " till " + endAt(r.end, r.start, data.today)); // slutar perioden ett annat dygn sägs vilket
    };
    var when = nar(run);
    box.textContent = "";
    var h = document.createElement("strong");
    h.textContent = neg ? "Minuspris på elen!" : "Nästan noll i spotpris.";
    // Under 1 öre visas en värdesiffra (−0,3), så att det inte står "lägst −0 öre".
    var lowest = Math.abs(run.min) < 0.95 ? run.min.toLocaleString("sv-SE", { maximumSignificantDigits: 1 })
      : run.min > CHEAP_ORE - 0.5 ? (Math.floor(run.min * 10 + 1e-6) / 10).toLocaleString("sv-SE") // 4,8 och inte "lägst 5" under gränsen 5
      : Math.round(run.min).toLocaleString("sv-SE");
    var txt = " " + when.charAt(0).toUpperCase() + when.slice(1) + " är elpriset " +
      (neg ? "under noll (lägst " + lowest + " öre/kWh)" : "under " + CHEAP_ORE + " öre/kWh (lägst " + lowest + " öre)") +
      (neg && (hela.start < neg.start || hela.end > neg.end) ? (neg.start.getTime() <= now || neg.start.getTime() === hela.start.getTime() ? ". Sedan är det under " + CHEAP_ORE + " öre fram till " + endAt(hela.end, minut, data.today) :
        ". Under " + CHEAP_ORE + " öre är det " + nar(hela)) : "") +
      (contract === "hour" ? (fees > 0 ? ". Med nätavgift, skatt och påslag betalar du ca " + num(Math.max(0, run.min) + fees, 0) + " öre/kWh." : ". Nätavgift, skatt och påslag tillkommer.") :
        ". Det gäller kvartspris. Med " + (contract === "fixed" ? "fast pris" : "månadspris") + " är ditt elpris detsamma hela dygnet.");
    box.append(h, txt);
    box.hidden = false;
  }

  function renderStats(slots, s, data) {
    var today = slots.filter(function (sl) { return sl.key.slice(0, 10) === data.today; });
    if (!today.length) return;
    var sp = spotOnly(s);
    var min = today[0], max = today[0], sum = 0, weight = 0;
    today.forEach(function (sl) {
      var p = effectivePrice(sl.spot, sp);
      if (p < effectivePrice(min.spot, sp)) min = sl;
      if (p > effectivePrice(max.spot, sp)) max = sl;
      var w = (sl.end - sl.start) / 3.6e6;
      sum += p * w;
      weight += w;
    });
    $("stats-title").textContent = "Dagens elpris i " + s.area + (s.vat ? " (inkl. moms)" : " (exkl. moms)");
    setVal($("today-min"), effectivePrice(min.spot, sp), ore);
    $("today-min-t").textContent = hm(min.start) + "–" + hm(min.end);
    setVal($("today-avg"), sum / weight, ore);
    setVal($("today-max"), effectivePrice(max.spot, sp), ore);
    $("today-max-t").textContent = hm(max.start) + "–" + hm(max.end);
    // Elområdessidorna: kort sammanfattning direkt under rubriken.
    var top = $("area-today");
    if (top) {
      var t = Date.now();
      var cur = today.filter(function (sl) { return sl.start.getTime() <= t && sl.end.getTime() > t; })[0];
      top.textContent = "";
      var b = document.createElement("strong");
      var vatTxt = s.vat ? " inkl. moms" : " exkl. moms";
      b.textContent = (cur ? "Just nu " + ore(effectivePrice(cur.spot, sp)) : "Snitt idag " + ore(sum / weight)) + "/kWh" + vatTxt;
      var link = document.createElement("a");
      link.href = "#chart-card";
      link.textContent = "Se diagrammet ↓";
      top.append(b, " · idag lägst " + ore(effectivePrice(min.spot, sp)) + " kl. " + hm(min.start) + ", högst " +
        ore(effectivePrice(max.spot, sp)) + " kl. " + hm(max.start) + ". ", link);
      top.hidden = false;
    }
  }

  // Utan vald bil: billigaste 4 timmarna i följd (räcker ofta för en vanlig dags körning),
  // som en rad under diagrammet och markerat i diagrammet. Med bil visar resultatet laddfönstret.
  function bestWindow(slots, s, now) {
    // Kandidater: nu, eller början av varje kommande prisperiod – alltid fulla 4 timmar.
    var starts = [now], best = null;
    slots.forEach(function (h) { if (h.start.getTime() > now) starts.push(h.start.getTime()); });
    starts.forEach(function (t) {
      var r = simulate(slots, t, 4, { vat: s.vat, fees: 0, power: 1 }); // 1 kW i 4 h: kostnaden / 4 = snittpriset
      if (r && (!best || r.cost < best.sum - 1e-9)) best = { sum: r.cost, start: r.start, end: r.end };
    });
    return best;
  }
  function renderBestWindow(win, data, now, wide) {
    var el = $("chart-best");
    el.textContent = "";
    el.hidden = !win;
    if (!win) return;
    var b = document.createElement("strong");
    b.textContent = (win.start.getTime() <= now + 1000 ? "nu" : dayWord(win.start, data.today) + " kl. " + hm(win.start)) + "–" + hm(win.end);
    el.append("Billigast att ladda 4 timmar i följd: ", b, ", i snitt " + ore(win.sum / 4) + "/kWh. " + (wide ? "Nästan lika billigt om du börjar senast " + endAt(wide.latest, new Date(Math.floor(now / 6e4) * 6e4), data.today) + ". " : "") + "Välj din bil ovan för att räkna på just din laddning.");
  }

  // Jämför månadskostnaden för laddning med olika elavtal, inkl. moms och de rörliga
  // avgifterna (nätavgift, energiskatt och påslag) som i resten av kalkylatorn.
  function renderCompare(slots, s, best, energy, data) {
    var withVat = { power: s.power, vat: true, fees: 0 };

    var today = slots.filter(function (sl) { return sl.key.slice(0, 10) === data.today; });
    var sum = 0, w = 0;
    today.forEach(function (sl) {
      var h = (sl.end - sl.start) / 3.6e6;
      sum += effectivePrice(sl.spot, withVat) * h;
      w += h;
    });
    var avg = w ? sum / w : null;

    // Smart laddning en vanlig dag: bilen laddar under dygnets billigaste
    // perioder (hela dygnet, inte bara resten av dagen), så att jämförelsen
    // med dygnets snittpris blir rättvis.
    var smart = null;
    if (today.length) {
      var need = energy / s.power, got = 0, cost = 0;
      today.slice().sort(function (a, b) { return a.spot - b.spot; }).some(function (sl) {
        var h = Math.min((sl.end - sl.start) / 3.6e6, need - got);
        cost += effectivePrice(sl.spot, withVat) * h;
        got += h;
        return got >= need - 1e-9;
      });
      smart = got > 0 ? cost / got : null;
    }

    var smartToday = smart;
    var fixedOre = s.contractFixed;

    var monthKwh = s.milPerMonth * s.kwhPerMil * useFactor(s) / lossFactor(s);
    // Helst de senaste 30 dygnens riktiga priser; annars dagens priser tills de är hämtade.
    var st = contractStats(loadLast30(s.area, data.today), (monthKwh || 125 * s.kwhPerMil / lossFactor(s)) / 30, s.power);
    if (st && st.n < 25) st = null; // för få dygn gick att hämta: räkna på dagens priser och säg det
    // Medan dygnen hämtas visas inga belopp: ett enda dygn kan ge en helt annan bild än 30.
    var hamtar = !last30[s.area + data.today].days;
    if (st) { smart = st.smart * 1.25; avg = st.avg * 1.25; } else if (hamtar) smart = avg = null;
    renderPerMil(slots, s, smartToday, best, energy, st, data);
    var mine = s.contract === "fixed" ? 2 : s.contract === "month" ? 1 : 0;
    var rows = [
      { name: "Kvartspris + smart laddning", desc: hamtar ? "Hämtar de senaste 30 dagarnas priser …" : st ? "Dygnets billigaste kvartar, de senaste 30 dagarna" : "Dygnets billigaste kvartar", price: smart },
      { name: "Rörligt månadspris", desc: hamtar ? "Hämtar de senaste 30 dagarnas priser …" : st ? "Snittet de senaste 30 dagarna" : "Ungefär dygnets snittpris", price: avg },
      { name: "Fast pris", desc: fixedOre == null ? "Välj Fast pris under Elavtal och fyll i ett pris för att jämföra" : mine === 2 ? "Ditt pris" : "Priset du fyllt i under Elavtal",
        price: fixedOre != null ? fixedOre / 100 : null }
    ];
    rows[mine].mine = true;
    // Fast pris: elnätets del följer ändå spotpriset, här periodens snitt.
    rows.forEach(function (r, i) {
      r.avgift = s.fees / 100 + (i === 2 ? (avg == null ? 0 : natRorligt(s, avg)) : r.price == null ? 0 : natRorligt(s, r.price));
      r.month = r.price == null ? null : (r.price + r.avgift) * monthKwh;
    });
    var valid = rows.filter(function (r) { return r.month != null; });
    var maxMonth = Math.max.apply(null, valid.map(function (r) { return Math.max(r.month, 0); }).concat([1]));
    var cheapest = valid.slice().sort(function (a, b) { return a.month - b.month; })[0];

    var list = $("compare-rows");
    list.innerHTML = "";
    rows.forEach(function (r) {
      var li = document.createElement("li");
      // Rutan markerar avtalet du valt under Elavtal; det billigaste får bara etiketten "Billigast"
      // och grön stapel – annars ser ett billigare avtal ut att vara valt.
      var isCheapest = r === cheapest && valid.length > 1 && monthKwh > 0;
      li.className = (r.mine ? "mine" : "") + (isCheapest ? " cheapest" : "");
      var top = document.createElement("div");
      top.className = "cmp-top";
      var name = document.createElement("span");
      name.className = "cmp-name";
      name.textContent = r.name;
      if (r.mine) {
        var tag = document.createElement("em");
        tag.className = "cmp-mine";
        tag.textContent = "Ditt avtal";
        name.append(" ", tag);
      }
      if (isCheapest) {
        var low = document.createElement("em");
        low.className = "cmp-mine cmp-cheap";
        low.textContent = "Billigast";
        name.append(" ", low);
      }
      var cost = document.createElement("strong");
      cost.textContent = r.month == null ? "–" : krHel(r.month) + "/mån";
      top.append(name, cost);
      var sub = document.createElement("small");
      if (r.price == null) sub.textContent = r.desc;
      else {
        // Delarna visas med tiondelar var för sig, så att elpriset inte ändras när avgiften gör det.
        var tenth = function (v) { return Math.round(v * 10 + 1e-6) / 10 + 0; };
        var elOre = tenth(r.price * 100), feeOre = tenth(r.avgift * 100);
        sub.textContent = r.desc + (r.month == null || !s.milPerMonth ? "" : " · " + kr2(r.month / s.milPerMonth) + "/mil") +
          " · " + num(elOre + feeOre, 1) + "\u00a0öre/kWh" + (s.fees ? " (elpris " + num(elOre) + " + avgifter " + num(feeOre) + ")" : "");
      }
      var bar = document.createElement("div");
      bar.className = "cmp-bar";
      bar.hidden = r.month == null || !monthKwh;
      var fill = document.createElement("i");
      fill.style.width = r.month == null ? "0" : Math.max(2, Math.max(r.month, 0) / maxMonth * 100) + "%";
      bar.appendChild(fill);
      li.append(top, sub, bar);
      list.appendChild(li);
    });

    var out = $("compare-summary");
    out.textContent = "";
    out.hidden = !monthKwh;
    if (!monthKwh) {
      // Ingen körsträcka: genvägen "körsträckan du angett" i ingressen räcker, så ingen text här.
    } else if (hamtar) {
      out.textContent = "Hämtar de senaste 30 dagarnas priser …";
    } else if (smart == null) {
      out.textContent = "Dagens priser behövs för jämförelsen. Försök igen om en stund.";
    } else {
      // Jämför kvartspris med ditt avtal (månadspris eller fast pris). Med kvartspris: med månadspris eller ifyllt fast pris.
      var other = rows[mine === 0 ? (fixedOre != null ? 2 : 1) : mine];
      var otherName = other === rows[2] ? (mine === 2 ? "ditt fasta pris" : "det fasta pris du fyllt i") : mine === 1 ? "ditt månadspris" : "rörligt månadspris";
      var when = st ? "De senaste 30 dagarna" : "Med dagens priser";
      var b1 = document.createElement("strong");
      if (other.month != null && Math.abs(other.month - rows[0].month) < 0.5) {
        out.append(when + " hade kvartspris med smart laddning kostat ungefär lika mycket som " + otherName + ".");
      } else if (other.month != null && rows[0].month <= other.month) {
        var diff = other.month - rows[0].month;
        b1.textContent = "Ca " + krHel(diff) + " billigare";
        out.append(bigLine(b1, " i månaden med kvartspris."), when + " hade kvartspris med smart laddning kostat så mycket mindre än " + otherName + "." + (st ? " Om alla månader vore likadana blir det " + krHel(diff * 12) + " per år." : ""));
      } else if (other.month != null) {
        b1.textContent = "Ca " + krHel(rows[0].month - other.month) + " dyrare";
        out.append(bigLine(b1, " i månaden med kvartspris."), when + " hade kvartspris med smart laddning kostat så mycket mer än " + otherName + ".");
      } else {
        out.textContent = "Fyll i ditt fasta pris för att jämföra.";
      }
    }
    if (monthKwh && smart != null) {
      var perDygn = monthKwh / 30 / s.power;
      if (perDygn < 24) out.append(" Det förutsätter att bilen är inkopplad och laddar under dygnets billigaste kvartar, ca " + duration(perDygn) + " varje dygn. Jämför också avtalens fasta avgifter, de är inte med.");
    }
    // Orkar laddaren inte leverera månadens el ens dygnet runt? Då är beloppen bara teoretiska.
    var maxKwh = 30 * 24 * s.power;
    if (monthKwh > maxKwh + 0.5) {
      out.append(" Obs: med " + num(s.power) + "\u00a0kW hinner bilen få högst " + num(maxKwh, 0) + " kWh på 30 dagar, även om den laddar dygnet runt. " +
        "Det saknas ca " + num(monthKwh - maxKwh, 0) + " kWh för din körsträcka, så beloppen är teoretiska.");
    }
    $("compare-note").textContent = (monthKwh
      ? "Uppskattning för " + num(monthKwh, 0) + " kWh i månaden" + extrasText(s)
      : "Fyll i din körsträcka under Inställningar, så räknar vi på din månadsförbrukning") + (!monthKwh || hamtar ? ". " : st ? ", räknat på elpriserna i " + s.area + " de senaste " + st.n + " dagarna. " : ", som om varje dag hade samma priser som idag. ") +
      "Smart laddning betyder att laddaren får starta och stoppa så att bilen laddar under dygnets billigaste kvartar" +
      (monthKwh ? ", ca " + duration(Math.min(24, monthKwh / 30 / s.power)) + " per dygn" : "") + " – laddar du direkt när du kommer hem blir kvartspris dyrare. " +
      (s.fees
        ? "Beloppen är inkl. moms och " + num(s.fees, 1) + " öre/kWh för nätavgift, energiskatt och påslag, men utan fasta månadsavgifter." +
          (fixedOre ? " Ingår påslaget redan i ditt fasta pris, dra av det från priset, annars visas fast pris lite för dyrt." : "")
        : "Priserna är inkl. moms men utan nätavgift, energiskatt, påslag och månadsavgift.");
  }

  function kr2(v) {
    if (Math.abs(v) < 0.005) v = 0;
    return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0kr";
  }

  // Kostnad per mil: elbil (smart laddning och ladda nu) mot bensinbil.
  function renderPerMil(slots, s, smartSpot, best, energy, last, data) {
    var now = Date.now();
    var withVat = { power: s.power, vat: true, fees: 0, hogTid: s.hogTid, natAndel: s.natAndel, fri: s.fri }; // med Nackas högre överföring på dagen
    var current = slots.filter(function (sl) {
      return sl.start.getTime() <= now && sl.end.getTime() > now;
    })[0];
    var nowSpot = current ? effectivePrice(current.spot, withVat) : null;
    // Samma laddning som i resultatet ovan: snittpriset för hela laddningen om den startar nu,
    // och för den billigaste starttiden. Annars kunde "laddar nu" (bara kvartens pris) se
    // billigare ut än smart laddning (snittet över flera timmar).
    if (energy > 0) {
      var runNow = simulate(slots, now, energy, withVat);
      // Räcker inte priserna för hela laddningen visas ingen rad för "laddar nu" – kvartens pris säger för lite.
      nowSpot = runNow ? runNow.cost / energy : null;
      var runBest = best && simulate(slots, best.start.getTime(), energy, withVat);
      // Räcker inte de publicerade priserna för hela laddningen finns inget "billigaste" att visa.
      smartSpot = runBest ? Math.min(runBest.cost / energy, runNow ? runNow.cost / energy : Infinity) : null;
    }
    var kwhPerMil = s.kwhPerMil * useFactor(s) / lossFactor(s);
    var grid = s.fees / 100;
    var rows;
    if (s.contract === "hour") {
      rows = [
        { name: "Elbil, billigaste laddningen", spot: smartSpot, once: true },
        { name: "Elbil, laddar nu", spot: nowSpot, once: true },
        { name: "Elbil, snitt senaste 30 dagarna", spot: last ? last.avg * 1.25 : null, avg30: true },
        { name: "Bensinbil", petrol: true },
        { name: "Dieselbil", diesel: true }
      ].filter(function (r) { return r.petrol || r.diesel || r.spot != null; });
    } else {
      var mAvg = monthAvgSpot(s.area, currentSlots);
      rows = [
        { name: s.contract === "fixed" ? "Elbil, ditt fasta pris" : "Elbil, ditt månadspris",
          spot: s.contract === "fixed" ? (s.contractFixed != null ? s.contractFixed / 100 : null) : (mAvg ? mAvg.spot * 1.25 : null) },
        { name: "Bensinbil", petrol: true },
        { name: "Dieselbil", diesel: true }
      ];
    }
    rows.forEach(function (r) {
      if (r.petrol || r.diesel) {
        var pr = r.petrol ? s.petrol : s.diesel, use = r.petrol ? s.lpm : s.dpm;
        r.perMil = pr != null && use ? pr * use : null;
        r.desc = num(use, 2) + " l/mil" + (pr == null ? " · fyll i ett pris per liter" : " · " + kr2(pr) + "/l");
      } else {
        if (r.spot != null && !r.once) r.nat = natRorligt(s, s.contract === "fixed" && last ? last.avg * 1.25 : r.spot); // i ett enda pass är den redan med
        r.perMil = r.spot == null ? null : (r.spot + grid + (r.nat || 0)) * kwhPerMil;
        r.desc = kwhPerMil.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
          " kWh/mil" + extrasText(s) + (s.contract === "month" ? " · snittpriset hittills i månaden" : "") + " · " + (r.spot == null ? "–" : ore(r.spot + grid + (r.nat || 0)) + "/kWh totalt" + (!r.once && !r.avg30 && s.hogTid && hogText(s, stockholmDate(new Date(now)), 0) ? ", och ca " + Math.round(s.hogTid[0] * 100) + "\u00a0öre mer vardagar kl.\u00a0" + s.hogTid[1] + "–" + s.hogTid[2] : "")) + (r.once ? " · gäller bara det laddpasset" : "");
      }
    });
    var valid = rows.filter(function (r) { return r.perMil != null; });
    var max = Math.max.apply(null, valid.map(function (r) { return Math.max(r.perMil, 0); }).concat([0.01]));
    var cheapest = valid.slice().sort(function (a, b) { return a.perMil - b.perMil; })[0];

    var list = $("permil-rows");
    list.innerHTML = "";
    rows.forEach(function (r) {
      var li = document.createElement("li");
      if (r === cheapest && valid.length > 1) li.className = "best";
      var top = document.createElement("div");
      top.className = "cmp-top";
      var name = document.createElement("span");
      name.className = "cmp-name";
      name.textContent = r.name;
      var cost = document.createElement("strong");
      cost.textContent = r.perMil == null ? "–" : kr2(r.perMil) + "/mil";
      top.append(name, cost);
      var sub = document.createElement("small");
      sub.textContent = r.desc;
      var bar = document.createElement("div");
      bar.className = "cmp-bar";
      var fill = document.createElement("i");
      fill.style.width = r.perMil == null ? "0" : Math.max(2, Math.max(r.perMil, 0) / max * 100) + "%";
      bar.appendChild(fill);
      li.append(top, sub, bar);
      list.appendChild(li);
    });

    var out = $("permil-summary");
    out.textContent = "";
    var ev = rows[0];
    var fuels = rows.filter(function (r) { return (r.petrol || r.diesel) && r.perMil != null; });
    if (!(ev.petrol || ev.diesel) && ev.perMil != null && fuels.length) {
      var parts = fuels.map(function (f) {
        var d = f.perMil - ev.perMil, b = document.createElement("strong");
        b.textContent = kr2(Math.abs(d)) + (d >= 0 ? " billigare" : " dyrare");
        return { d: d, b: b, what: f.petrol ? "bensinbilen" : "dieselbilen" };
      });
      out.append(ev.avg30 ? "Med snittpriset de senaste 30 dagarna är elbilen per mil "
        : ev.once ? "Med det billigaste laddpasset är elbilen per mil " : "Per mil är elbilen ");
      parts.forEach(function (x, k) {
        if (k) out.append(" och ");
        out.append(x.b, " än " + x.what);
      });
      out.append(".");
      // Året räknas inte på en enda laddning: elpriset är snittet de senaste 365 dagarna (eller ditt fasta
      // pris) och förbrukningen är utan vinterpåslag, eftersom det bara är kallt en del av året.
      var yearSpot = s.contract === "fixed" ? ev.spot : yearAvgSpot(s.area, data);
      if (yearSpot != null && s.milPerMonth) {
        if (s.contract !== "fixed") yearSpot *= 1.25;
        var evYear = (yearSpot + grid) * s.kwhPerMil / (s.losses ? LOSS_FACTOR : 1);
        var saved = fuels.map(function (f) { return Math.round((f.perMil - evYear) * s.milPerMonth * 12 / 10) * 10; });
        var lo = Math.min.apply(null, saved), hi = Math.max.apply(null, saved);
        // Hinner laddaren inte med årets el ens dygnet runt visas ingen besparing.
        var yearKwh = s.milPerMonth * 12 * s.kwhPerMil / (s.losses ? LOSS_FACTOR : 1), maxYear = 365 * 24 * s.power;
        if (yearKwh > maxYear + 0.5) {
          out.append(" Ingen besparing per år visas: körsträckan kräver ca " + num(yearKwh, 0) + " kWh om året, men med " +
            num(s.power) + "\u00a0kW hinner bilen få högst " + num(maxYear, 0) + " kWh.");
        } else if (lo > 0) {
          var by = document.createElement("strong");
          by.textContent = Math.round(lo / 100) === Math.round(hi / 100) ? krHel(lo) : krHel(lo).replace(/\u00a0kr$/, "") + "–" + krHel(hi);
          out.prepend(bigLine("Spara ungefär ", by, " om året med elbil."));
          out.append(" Året är räknat på " + num(s.milPerMonth * 12, 0) + " mil och " +
            (s.contract === "fixed" ? "ditt fasta pris" : "snittpriset i " + s.area + " de senaste 365 dagarna (" + ore(yearSpot) + "/kWh plus avgifter)") +
            (s.winter ? " och utan vinterpåslag" : "") + ".");
        }
      }
    }
    $("permil-note").textContent = (s.car === "custom" ? "Annan bil räknas med en antagen förbrukning på " + num(DEFAULT_KWH_PER_MIL) + " kWh/mil. " : "") + "Endast drivmedel – inte skatt, försäkring eller service. " +
      "Elpriset är inkl. moms" + extrasText(s, true) +
      ". Körsträckan hämtas från " + (form.classList.contains("collapsed") ? "dina inställningar ovan." : "Körsträcka ovan.");
  }

  // ---------- Uppstart ----------

  function refresh(force) {
    var s = readSettings();
    // Inget elområde valt än (ny besökare): inget att hämta, render() ber om ett val.
    if (!s.area) { currentArea = null; currentSlots = null; render(); return; }
    var today = stockholmDate(new Date());
    if (!force && s.area === currentArea && today === loadedForDate && currentSlots && currentSlots.hasTomorrow) {
      render();
      return;
    }
    if (s.area !== currentArea) {
      currentSlots = null;
      if ($("results").hidden) setStatus("Hämtar elpriser för " + s.area + "…");
      else $("results").classList.add("switching");
    }
    var area = s.area;
    if (force) cache = {};
    loadPrices(area).then(function (data) {
      if (readSettings().area !== area) return; // användaren hann byta område
      if (currentArea !== area) animateNext = true;
      currentArea = area;
      currentSlots = data;
      loadedForDate = data.today;
      $("results").classList.remove("switching");
      setStatus("");
      render();
    }).catch(function (err) {
      if (readSettings().area !== area) return;
      currentArea = null;
      currentSlots = null;
      $("results").classList.remove("switching");
      $("results").hidden = true;
      setStatus("Kunde inte hämta elpriserna just nu (" + err.message + "). Försök igen om en stund.", true);
    });
  }

  // Bilsidorna (t.ex. ladda-kia-ev9.html) har ingen kalkylator, bara rutan med dagens kostnad.
  if ($("car-price")) { bilSvep(); bilPris(); return; }

  populateCars();
  initCarSearch();
  initTwo();
  initEffekt();
  restoreSettings();
  // Bakåt eller framåt till en länk som redan är läst: den ligger i historiken (se nedan).
  var nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
  if (!location.hash && nav && nav.type === "back_forward" && history.state && history.state.link) history.replaceState(null, "", history.state.link);
  // "Räkna i kalkylatorn" på bilsidorna (./#bil=kia-ev9): börja med den bilen.
  // Länken sparas i historiken, så att bakåt och framåt hittar tillbaka till den.
  // Året och laddmålet som bilsidan visade följer med: ./#bil=kia-ev9&ar=2024&fran=20&till=80.
  var askCar = /^#bil=([\w-]+)((?:&\w+=\d+)*)$/.exec(location.hash), opened = askCar || /^#dela&/.test(location.hash) ? location.hash : "";
  if (askCar) {
    var med = function (k) { var m = new RegExp("&" + k + "=(\\d+)").exec(askCar[2]); return m ? +m[1] : null; };
    if (findCar(askCar[1])) { $("car").value = askCar[1]; setYear(med("ar")); }
    if (med("fran") != null && med("till") <= 100 && med("fran") < med("till") && ($("from").value !== String(med("fran")) || $("to").value !== String(med("till")))) {
      lanadeNivaer = [$("from").value, $("to").value];
      $("from").value = med("fran"); $("to").value = med("till");
      keepSocOrder(null);
    }
    history.replaceState({ link: opened }, "", location.pathname + location.search);
  }
  var askOmr = /^#omr=(SE[1-4])$/.exec(location.hash);
  if (askOmr) {
    omrLast = "";
    form.querySelectorAll('input[name="area"]').forEach(function (i) { i.checked = i.value === askOmr[1]; });
    lanatOmr = true;
    history.replaceState(null, "", location.pathname + location.search);
  }
  // En delad beräkning (./#dela&bil=...): visa avsändarens val.
  if (/^#dela&/.test(location.hash)) {
    applyShared(readShared(location.hash));
    sharedView = true;
    ["input", "change"].forEach(function (t) { form.addEventListener(t, function () { sharedView = false; }, true); });
    history.replaceState({ link: opened }, "", location.pathname + location.search);
  }
  // Har besökaren redan valt bil fälls bil- och laddningsinställningarna ihop.
  var startCollapsed = !!$("car").value && !!form.querySelector('input[name="area"]:checked');
  // Elområdessidor (t.ex. elpris-se3.html) startar alltid i sitt eget område.
  var pageArea = document.querySelector("[data-area]");
  if (pageArea) {
    var r = form.querySelector('input[name="area"][value="' + pageArea.getAttribute("data-area") + '"]');
    if (r) r.checked = true;
    startCollapsed = !!$("car").value;
  }
  // Klistras en sådan länk in i en flik där sidan redan är öppen byts bara det efter #. Då läses sidan in på nytt,
  // så att allt räknas om precis som i en ny flik.
  addEventListener("hashchange", function () {
    if (!/^#(dela&|bil=|vinter$)/.test(location.hash)) return;
    scrollTo(0, 0);
    location.reload();
  });
  addEventListener("popstate", function (e) {
    var link = e.state && e.state.link || "";
    if (location.hash || link === opened) return;
    if (link) history.replaceState(null, "", link);
    location.reload();
  });
  showChosen();
  // Länken "Räkna med vinter" (./#vinter) från vintersidan: slå på vinterläget och visa temperaturrutan.
  askWinter = location.hash === "#vinter";
  if (askWinter) { $("winter").checked = true; startCollapsed = false; }
  setCollapsed(startCollapsed);
  document.documentElement.classList.add("klar"); // visar sidan för den som har sparade val, se .ater i style.css
  if (askWinter) addEventListener("load", function () {
    setTimeout(function () { $("g-temp").open = true; $("temp-rad").scrollIntoView({ block: "center" }); }, 50);
    // Ta bort #vinter ur adressen så att en omladdning inte slår på vintern igen.
    if (history.replaceState) history.replaceState(null, "", location.pathname + location.search);
  });
  var smooth = function () { return matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"; };
  if ($("settings-edit")) $("settings-edit").addEventListener("click", function () {
    setCollapsed(false);
    $("car-card").focus({ preventScroll: true });
    // Rutan öppnas där den står; rulla bara om dess överkant ligger dold under menyraden.
    var box = $("area-card").hidden ? $("car-card") : $("area-card");
    var head = document.querySelector(".site-header, header"), hh = head ? head.getBoundingClientRect().bottom : 0;
    var rubrik = box.querySelector(".step-n"); // rubriken står ovanför rutan
    var top = (rubrik && rubrik.getClientRects().length ? rubrik : box).getBoundingClientRect().top;
    if (top < hh + 8) scrollBy({ top: top - hh - 12, behavior: smooth() });
  });
  // En genväg längre ner (t.ex. till körsträckan) öppnar inställningarna vid just det valet.
  document.addEventListener("click", function (e) {
    var chip = e.target.closest && e.target.closest("[data-goto]");
    if (!chip || !$(chip.getAttribute("data-goto"))) return;
    // Hoppa direkt till fältet: rutan vecklas ut långt ovanför, så ingen glidning.
    if (form.classList.contains("collapsed")) applyCollapsed(false);
    var target = $(chip.getAttribute("data-goto"));
    if (target.closest(".grupp")) target.closest(".grupp").open = true;
    var box = target.closest(".field, .toggle, .card") || target;
    var input = target.type === "number" ? target : box.querySelector('input:checked, input:not([type="hidden"]), select') || target;
    box.scrollIntoView({ block: "center" });
    if (input.focus) input.focus({ preventScroll: true });
  });

  form.querySelectorAll("[data-collapse]").forEach(function (b) {
    b.addEventListener("click", function () {
      setCollapsed(true);
      $("settings-edit").focus({ preventScroll: true });
      // Startsidan: visa bilen högst upp.
      if ($("hero-car") && !$("hero-car").hidden) { scrollTo(0, 0); return; }
      var top = $("settings-summary").getBoundingClientRect().top;
      if (top < 64 || top > innerHeight - 80) $("settings-summary").scrollIntoView({ block: "center" });
    });
  });

  // Knapparna för laddeffekt styr den dolda listan som resten av koden läser.
  form.querySelectorAll('input[name="power-pick"]').forEach(function (r) {
    r.addEventListener("input", function () { $("power").value = r.value; });
  });
  // En egen effekt över huvudsäkringen skrivs om till den högsta som går när besökaren lämnar fältet.
  $("power-custom").addEventListener("blur", function () { setTimeout(render, 0); });
  form.addEventListener("input", function (e) {
    if (e.target.id === "car-search") { openSuggest(); return; }
    // Bara besökarens egna ändringar: återställning skickar också händelser. Dragna reglage räknas i startBatt.
    if (e.isTrusted && /^(from|to|klar|ready)$/.test(e.target.name)) matSteg("3-andrat");
    if (e.target.id === "winter" && e.isTrusted && e.target.checked && winterTime && Date.now() - winterTime > TEMP_ALDER) fetchTemp(true); // gammal temperatur
    if (e.target.name === "winter-level") { setWinterTemp(""); $("winter").checked = e.target.value !== "off"; }
    if (e.target.name === "area") lanatOmr = false;
    if (e.target.name === "area" && !areaFound) { areaNo++; $("area-here").disabled = false; renderHere(); $("area-here-status").textContent = ""; }
    // På en elområdessida öppnar ett annat elområde det områdets sida.
    if (pageArea && e.target.name === "area" && e.target.value !== pageArea.getAttribute("data-area")) {
      location.href = "elpris-" + e.target.value.toLowerCase();
      return;
    }
    if (e.target.id === "from" || e.target.id === "to") { lanadeNivaer = null; keepSocOrder(e.target); }
    if (e.target.name === "area") refresh(false);
    else render();
  });
  form.addEventListener("change", function (e) {
    if (e.target.id === "from") toBefore = null; // släppt
    if (e.target.name === "area") { refresh(false); visaIdag(); tillBilen(); }
  });
  // Första besöket: när elområdet är valt rullar sidan fram till bilen, om den inte redan syns.
  function tillBilen() {
    var kort = $("car-card"), ruta = kort.querySelector(".car-search-wrap").getBoundingClientRect();
    if ($("car").value || innerWidth >= 1000 || ruta.bottom < innerHeight - 40) return;
    scrollBy({ top: kort.getBoundingClientRect().top - 130, behavior: smooth() });
  }
  // Raden under rubriken: vad en vanlig laddning (40 kWh på fyra timmar) kostar idag som billigast och som dyrast.
  function visaIdag() {
    var el = $("intro-idag");
    if (!el || $("car").value) return;
    var omr = (form.querySelector('input[name="area"]:checked') || {}).value || "SE3", nu = new Date(), idag = stockholmDate(nu);
    Promise.all([fetchDay(omr, idag), fetchDay(omr, stockholmDate(new Date(nu.getTime() + 864e5))).catch(function () { return null; })]).then(function (dagar) {
      if (((form.querySelector('input[name="area"]:checked') || {}).value || "SE3") !== omr) return; // området byttes under tiden
      var rader = (dagar[0] || []).concat(dagar[1] || []), bast = null, dyrast = null, TIM = 4 * 36e5;
      // Fyra timmar i rad som inte har börjat än. Under kvällen, innan morgondagens priser finns, räknas hela dygnet.
      var sok = function (fran) {
        bast = dyrast = null;
        rader.forEach(function (r, i) {
          var p = 0, t = 0, j = i;
          if (r.start < fran) return;
          for (; j < rader.length && t < TIM; j++) { p += rader[j].spot * (rader[j].end - rader[j].start); t += rader[j].end - rader[j].start; }
          if (t !== TIM) return;
          var pass = { start: r.start, end: rader[j - 1].end, cost: 40 * (p / TIM * 1.25 + stdAvgift(omr) / 100) };
          if (!bast || pass.cost < bast.cost) bast = pass;
          if (!dyrast || pass.cost > dyrast.cost) dyrast = pass;
        });
      };
      sok(nu);
      if (!bast) sok(0);
      if (!bast) { el.hidden = true; return; }
      var ny = function (n, text, klass) { var e = document.createElement(n); e.textContent = text; if (klass) e.className = klass; return e; };
      var passerat = bast.end <= nu, rad = ny("span", "", "idag-rad"), graf = ny("span", "", "idag-graf"), timmar = {}, max = 0;
      rad.append(ny("strong", passerat ? "Idag kl.\u00a0" + hm(bast.start) + "–" + hm(bast.end) : dayWord(bast.start, idag).replace(/^./, function (c) { return c.toUpperCase(); }) + " kl.\u00a0" + hm(bast.start) + "–" + hm(bast.end)), ny("b", krHel(bast.cost)));
      rader.forEach(function (r) {
        var h = Math.floor(r.start / 36e5);
        (timmar[h] = timmar[h] || { p: [], pa: false }).p.push(r.spot);
        if (r.start >= bast.start && r.start < bast.end) timmar[h].pa = true;
      });
      var staplar = Object.keys(timmar).sort(function (a, b) { return a - b; }).map(function (h) { var x = timmar[h]; x.v = Math.max(0, x.p.reduce(function (a, b) { return a + b; }, 0) / x.p.length); max = Math.max(max, x.v); return x; });
      staplar.forEach(function (x) { var i = ny("i", "", x.pa ? "pa" : ""); i.style.height = Math.max(6, max ? x.v / max * 100 : 6) + "%"; graf.append(i); });
      graf.setAttribute("aria-hidden", "true");
      el.textContent = "";
      el.append(ny("span", "Billigast att ladda " + (dagar[1] ? "" : "idag ") + "i " + omr + " " + { SE1: "Luleå", SE2: "Sundsvall", SE3: "Stockholm", SE4: "Malmö" }[omr], "idag-rubrik"), rad, graf,
        ny("small", "För en vanlig laddning på 40\u00a0kWh, med uppskattade avgifter." + (dyrast.cost - bast.cost >= 5 ? " När elen är som dyrast kostar den " + krHel(dyrast.cost) + "." : "")));
    }).catch(function () { el.hidden = true; });
  }
  visaIdag();
  $("fees").addEventListener("input", function () { feesEgen = true; });
  // Väljer man nätbolag när det står 80 används bolagets avgift, även om man har skrivit in 80 själv.
  $("effekt-bolag").addEventListener("input", function () { if (arStdAvgift($("fees").value)) feesEgen = false; });
  $("fees").addEventListener("change", function () { // tömt fält: tillbaka till nätbolagets belopp
    if ($("fees").value.trim() === "") { feesEgen = false; render(); }
  });
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  startBatt();
  $("area-here").addEventListener("click", function () { findArea(); });
  $("area-las").querySelector("button").addEventListener("click", function () {
    sharedView = false;
    omrLast = "";
    $("area-here-status").textContent = "";
    render();
    (form.querySelector('input[name="area"]:checked') || $("area-here")).focus({ preventScroll: true });
  });
  $("winter-here").addEventListener("click", function () { sharedView = false; fetchTemp(false); });
  // Elområdet som kom från platsen uppdateras varje gång sidan laddas, och temperaturen när den är äldre än tio minuter,
  // men bara om platsåtkomst redan är tillåten, så att ingen fråga dyker upp av sig själv. Är den nekad sedan dess visas vinterrutan i stället.
  if (!sharedView && (omrLast && !pageArea || winterTemp != null && winterTime) && navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({ name: "geolocation" }).then(function (p) {
      if (p.state === "granted") {
        if (omrLast && !pageArea && $("area-here")) findArea(true);
        if ($("winter").checked && winterTemp != null && winterTime && Date.now() - winterTime > TEMP_ALDER) fetchTemp(true);
      }
      if (p.state === "denied" && winterTime) { tempFel = true; placeraTemp(); syncWinterPick(); renderWinterTemp(); }
    }).catch(function () {});
  }
  // Räkna med den lägre laddeffekt som ger lägst total kostnad.
  $("effekt-byt").addEventListener("click", function () {
    var kw = this.getAttribute("data-kw"), gammal = effektFore, s = readSettings();
    var nu = { power: s.power, val: [$("power").value, $("power-custom").value, $("power-dc").checked] };
    var tillbaka = gammal && effektSidor && Math.abs(effektSidor.lista[effektSidor.i].power - gammal.power) < .05;
    if (tillbaka) { // precis det som var valt innan
      $("power").value = gammal.val[0]; $("power-custom").value = gammal.val[1]; $("power-dc").checked = gammal.val[2];
    } else {
      var finns = !this.hasAttribute("data-egen") && form.querySelector('input[name="power-pick"][value="' + kw + '"]');
      $("power").value = finns ? kw : "custom";
      if (!finns) { $("power-custom").value = kw; $("power-dc").checked = false; }
    }
    effektFore = nu;
    effektFore.nyckel = [s.car, $("power").value, $("power-custom").value, $("power-dc").checked].join("/");
    effektVal = null;
    render();
    $("effekt-title").focus({ preventScroll: true });
  });
  // Svep i sidled (eller pilarna) byter laddeffekten som den valda jämförs med. Den högra kolumnen följer fingret.
  (function () {
    var yta = $("effekt-cols"), kol = $("effekt-h2").parentNode, start = null, lugn = matchMedia("(prefers-reduced-motion: reduce)");
    function flytta(x, ms) {
      kol.style.transition = ms && !lugn.matches ? "transform " + ms + "ms ease-out, opacity " + ms + "ms ease-out" : "none";
      kol.style.transform = x && !lugn.matches ? "translateX(" + x + "px)" : "";
      kol.style.opacity = x && !lugn.matches ? Math.max(0, 1 - Math.abs(x) / 130) : "";
    }
    function blad(dir) {
      if (!effektSidor || effektSidor.lista.length < 2) return flytta(0, 180);
      var ny = nastaEffekt(dir), s = readSettings();
      flytta(-130 * dir, 130);
      setTimeout(function () {
        effektVal = { power: ny.power, nyckel: [s.car, $("power").value, $("power-custom").value, $("power-dc").checked].join("/") };
        render();
        flytta(130 * dir, 0);
        void kol.offsetWidth;
        flytta(0, 200);
      }, lugn.matches ? 0 : 130);
    }
    yta.addEventListener("pointerdown", function (e) {
      if (!e.isPrimary || e.button || $("effekt-nav").hidden) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, pa: false };
    });
    yta.addEventListener("pointermove", function (e) {
      if (!start || e.pointerId !== start.id) return;
      var dx = e.clientX - start.x;
      if (!start.pa) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
        start.pa = true;
        yta.setPointerCapture(e.pointerId);
      }
      flytta(dx * .6, 0);
    });
    function slapp(e) {
      if (!start || e.pointerId !== start.id) return;
      var dx = e.clientX - start.x, pa = start.pa;
      start = null;
      if (!pa) return;
      if (e.type === "pointerup" && Math.abs(dx) > 40) blad(dx < 0 ? 1 : -1); else flytta(0, 180);
    }
    yta.addEventListener("pointerup", slapp);
    yta.addEventListener("pointercancel", slapp);
    $("effekt-lagre").addEventListener("click", function () { blad(1); });
    $("effekt-hogre").addEventListener("click", function () { blad(-1); });
  })();

  // Påminnelsen ovanför svaret: samma sak som krysset i fältet, men besökaren blir kvar vid svaret.
  // Snabbvalen för Klar senast fyller i tidsfältet, som resten av koden läser.
  form.querySelectorAll('input[name="klar"]').forEach(function (r) {
    r.addEventListener("input", function (e) {
      klarEgen = r.value === "egen";
      if (!klarEgen) $("ready").value = r.value;
      visaKlar();
      if (klarEgen && e.isTrusted && $("ready").showPicker) try { $("ready").showPicker(); } catch (err) { /* äldre webbläsare: tryck på fältet */ }
    });
  });
  if ($("ready-clear")) $("ready-clear").addEventListener("click", function () {
    $("ready").value = "";
    klarEgen = false;
    $("ready").dispatchEvent(new Event("input", { bubbles: true }));
  });

  // Återställ inställningarna till det en ny besökare ser (elområdes- och bilsidorna behåller sitt
  // område resp. sin bil). Momsvalet för elområdesrutorna och mörkt/ljust läge rörs inte.
  // Ett tryck på Ångra lägger tillbaka det som var sparat.
  var resetBackup = null, resetTimer = null, resetTick = null;
  function applyFormState(fromStorage) {
    var areaVat = $("area-vat") ? $("area-vat").checked : null;
    form.reset();
    feesEgen = false;
    $("car").value = ""; // listan har inget förval; reset() skulle annars välja den första bilen
    if (areaVat !== null) $("area-vat").checked = areaVat;
    lanadeNivaer = carYear = null;
    car2 = "";
    setWinterTemp("");
    tempFel = false;
    omrLast = "";
    areaNo++; // ett svar som är på väg gäller inte längre
    $("area-here").disabled = false;
    renderHere();
    $("area-here-status").textContent = "";
    if (fromStorage) restoreSettings();
    if (pageArea) {
      var pr = form.querySelector('input[name="area"][value="' + pageArea.getAttribute("data-area") + '"]');
      if (pr) pr.checked = true;
    }
    showChosen();
    $("car-search-status").textContent = "";
    // Låt fälten uppdatera sina reglage, markeringar och följdfält, utan att byta sida eller område.
    klarEgen = false;
    visaKlar();
    var egen = feesEgen; // händelserna nedan är inte besökarens, så de gör inte avgiften till ett eget belopp
    form.querySelectorAll("input, select").forEach(function (el) {
      if (el.name === "area" || el.id === "car-search") return;
      if ((el.type === "radio") && !el.checked) return;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      feesEgen = egen;
    });
    refresh(false);
  }
  function hideResetNote() {
    clearTimeout(resetTimer);
    clearInterval(resetTick);
    $("reset-note").hidden = true;
    resetBackup = null;
  }
  if ($("settings-reset")) $("settings-reset").addEventListener("click", function () {
    sharedView = false;
    try { resetBackup = localStorage.getItem(STORAGE_KEY); localStorage.removeItem(STORAGE_KEY); } catch (e) { resetBackup = null; }
    applyFormState(false);
    $("reset-note").hidden = false;
    $("reset-note").scrollIntoView({ block: "center" }); // rutan med knappen försvinner när bilen är borta
    clearTimeout(resetTimer);
    clearInterval(resetTick);
    // Nedräkning till dess att Ångra försvinner.
    var left = 10;
    $("reset-count").textContent = left + " s";
    resetTick = setInterval(function () {
      left -= 1;
      if (left > 0) $("reset-count").textContent = left + " s";
    }, 1000);
    resetTimer = setTimeout(hideResetNote, 10000);
  });
  if ($("settings-undo")) $("settings-undo").addEventListener("click", function () {
    var backup = resetBackup;
    hideResetNote();
    if (backup == null) return;
    try { localStorage.setItem(STORAGE_KEY, backup); } catch (e) { /* privat läge */ }
    applyFormState(true);
  });
  $("permil-form").addEventListener("input", function () { render(); });
  $("permil-form").addEventListener("submit", function (e) { e.preventDefault(); });

  // Uppdatera beräkningen varje minut, och hämta nya priser när morgondagen
  // publiceras eller dygnet byts.
  var lastFetch = Date.now();
  function tick() {
    var stale = currentSlots && !currentSlots.hasTomorrow && Date.now() - lastFetch > 15 * 60 * 1000;
    if (stale || stockholmDate(new Date()) !== loadedForDate) {
      lastFetch = Date.now();
      refresh(true);
    } else {
      render();
    }
  }
  setInterval(tick, 60 * 1000);
  // Mobiler pausar sidor i bakgrunden: kolla direkt när sidan visas igen.
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) tick();
  });

  // Bred skärm: inställningarna följer med när man skrollar. Är de högre än fönstret fastnar de först när
  // deras nederkant syns, så att allt går att nå.
  if (window.ResizeObserver) {
    var fast = function () { form.style.setProperty("--fast", Math.min(72, innerHeight - form.offsetHeight - 20) + "px"); };
    new ResizeObserver(fast).observe(form);
    addEventListener("resize", fast);
  }

  // Smal skärm: svaret följer med längst ner tills man har kommit fram till det, så att man ser vad
  // varje val gör med priset. Skärmläsare hoppar över raden, eftersom svaret redan finns på sidan.
  if ($("result-card") && $("best-time") && window.IntersectionObserver) {
    var rad = document.createElement("a"), radTid = document.createElement("span"), radPris = document.createElement("b");
    rad.className = "svar-rad"; rad.href = "#result-card"; rad.tabIndex = -1; rad.setAttribute("aria-hidden", "true");
    rad.append(radTid, radPris);
    document.body.append(rad);
    var visaRad = function () {
      var kort = $("result-card"), pris = $("cost-best").textContent;
      var finns = kort.getClientRects().length > 0 && /\d/.test(pris);
      radTid.textContent = $("best-time").hidden ? $("best-title").textContent : $("best-time").textContent;
      radPris.textContent = pris;
      // Raden viker undan medan man skriver eller letar bil, så att den aldrig ligger över fältet, förslagen eller knapparna.
      // Efter ett valt bilförslag är sökfältet fortfarande aktivt, men då ska svaret synas.
      var skriver = form.contains(document.activeElement) && document.activeElement.matches('input[aria-expanded="true"], input[type="number"], input[type="time"], select');
      rad.classList.toggle("syns", finns && !skriver && kort.getBoundingClientRect().top > innerHeight - 120);
    };
    form.addEventListener("focusin", visaRad);
    new MutationObserver(visaRad).observe(form, { subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
    form.addEventListener("focusout", function () { setTimeout(visaRad, 60); });
    new IntersectionObserver(visaRad, { rootMargin: "0px 0px -120px 0px" }).observe($("result-card"));
    addEventListener("scrollend", visaRad); // ett hopp förbi svaret märks inte ovanför
    new MutationObserver(visaRad).observe($("results"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
    rad.addEventListener("click", function (e) {
      e.preventDefault();
      $("result-card").scrollIntoView({ block: "start", behavior: smooth() });
    });
  }

  render();
  refresh(true);
})();
