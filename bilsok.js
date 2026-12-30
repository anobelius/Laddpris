/* Elladda – sökruta för bil på räknarsidorna (samma sökning som i kalkylatorn på startsidan).
 * Gör om en <select> med bilar till en sökruta med förslag. Valet sätts på selecten och
 * ett "change"-event skickas, så att räknarens egen kod fungerar som förut.
 * Användning: voltladdCarSearch("eb-car"). Kräver cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS || [];
  var MONO = {Cadillac: 1, Cupra: 1, Dacia: 1, Ferrari: 1, Genesis: 1, Jaecoo: 1, Jaguar: 1, Jeep: 1, Kia: 1, Leapmotor: 1, Lotus: 1, "Lynk & Co": 1, Maserati: 1, Mini: 1, NIO: 1, Nissan: 1, Omoda: 1, Opel: 1, Polestar: 1, Smart: 1, Volkswagen: 1, Volvo: 1, XPeng: 1, Zeekr: 1}; // mörka loggor som ljusas upp i mörkt läge – skrivs av scripts/bygg.js
  var LOGOS = {"abarth": 1, "alfa-romeo": 1, "alpine": 1, "audi": 1, "bentley": 1, "bmw": 1, "byd": 1, "cadillac": 1, "citroen": 1, "cupra": 1, "dacia": 1, "denza": 1, "ferrari": 1, "fiat": 1, "ford": 1, "genesis": 1, "hyundai": 1, "jaecoo": 1, "jaguar": 1, "jeep": 1, "kia": 1, "land-rover": 1, "leapmotor": 1, "lexus": 1, "lotus": 1, "lynk-co": 1, "maserati": 1, "maxus": 1, "mazda": 1, "mercedes-benz": 1, "mg": 1, "mini": 1, "mitsubishi": 1, "nio": 1, "nissan": 1, "omoda": 1, "opel": 1, "peugeot": 1, "polestar": 1, "porsche": 1, "renault": 1, "rolls-royce": 1, "skoda": 1, "smart": 1, "subaru": 1, "suzuki": 1, "tesla": 1, "toyota": 1, "volkswagen": 1, "volvo": 1, "xpeng": 1, "zeekr": 1}; // märken med logga i marken/ – skrivs av scripts/bygg.js
  var BRAND_ALIAS = { "Volkswagen": ["vw", "folkvagn"], "Mercedes-Benz": ["mb", "merca", "mercedes"], "Škoda": ["skoda"] };

  function norm(t) {
    return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  function words(t) {
    return String(t).replace(/(\d)\s*kwh\b/gi, "$1").split(/[\s\/\u2013-]+/).map(norm).filter(Boolean);
  }
  // Årtal i modellnamnet: "(2021–2025)", "(2026)" eller "(från 2025)". null om året inte framgår.
  // Bilar som fortfarande säljs räknas till och med i år: vad som går att köpa senare vet ingen.
  var NOW_YEAR = new Date().getFullYear();
  function years(c) {
    if (c.fran) return [c.fran, c.till || Math.max(NOW_YEAR, c.fran)]; // väntade bilar hittas på sitt startår
    var m = /\((från )?(20\d\d)(?:\u2013(20\d\d))?\)$/.exec(c.model);
    return m && [+m[2], m[1] ? NOW_YEAR : +(m[3] || m[2])];
  }
  // Modellnamnet ord för ord: "e", "ec4", "ec454"… för att känna igen när hela namnet är skrivet.
  function namn(c) {
    var t = "";
    return words(c.model).map(function (w) { return t += w; }).filter(function (w) { return w.length > 1; });
  }
  function modelAlias(c) {
    var a = [];
    var m = /^Model ([3YSX])\b/.exec(c.model);
    if (c.brand === "Tesla" && m) a.push("m" + m[1].toLowerCase(), "model" + m[1].toLowerCase());
    if (/e-tron/i.test(c.model)) a.push("etron");
    // "iX 40" är iX xDrive40: siffran efter xDrive och eDrive räcker.
    if ((m = /\b[xe]Drive(\d+)/.exec(c.model))) a.push(m[1]);
    if (/ID\.\d/.test(c.model)) a.push(norm(c.model.match(/ID\.\d/)[0]));
    return a;
  }
  // "från 2026" eller "2019–2024" för bilar utan årtal i namnet.
  function yearText(c) {
    return !c.fran ? "" : c.fran > NOW_YEAR ? "väntas " + c.fran : !c.till ? window.voltladdOppet("från " + c.fran) : c.till === c.fran ? String(c.fran) : c.fran + "\u2013" + c.till;
  }
  var SEARCH = CARS.map(function (c, i) {
    return {
      car: c, i: i,
      brandWords: words(c.brand).concat(BRAND_ALIAS[c.brand] || []),
      modelWords: words(c.model).concat(modelAlias(c), words(c.sok || "")),
      kwh: String(Math.round(c.kwh)), kwhNamn: (/(\d+) kWh/.exec(c.model) || [])[1], all: norm(c.brand + c.model),
      model: norm(c.model), namn: namn(c), years: years(c), senast: window.voltladdSenast(c)
    };
  });
  function suggest(q) {
    var qw = words(q), kap = /(\d+(?:[.,]\d+)?)\s*kwh\b/i.exec(q); // "77 kWh" är alltid batteriet
    if (kap) {
      qw = words(String(q).replace(/\d+(?:[.,]\d+)?\s*kwh\b/i, " "));
      kap = String(Math.round(+kap[1].replace(",", ".")));
    }
    if (!qw.length && !kap) return SEARCH.filter(function (s) { return s.car.popular; }).map(function (s) { return s.car; });
    var qj = qw.join("");
    // Ett sökt årtal (2010 och framåt) träffar bilar som såldes det året. e-2008 är ett modellnamn.
    var qy = qw.filter(function (w) { return /^20(1\d|[2-9]\d)$/.test(w); });
    var qo = qw.filter(function (w) { return qy.indexOf(w) < 0; });
    var hits = [];
    SEARCH.forEach(function (s) {
      var score = 0;
      var tokens = s.brandWords.concat(s.modelWords);
      if (kap && s.kwh !== kap && s.kwhNamn !== kap) return;
      if (qy.length) {
        if (!s.years || !qy.every(function (y) { return s.years[0] <= +y && +y <= s.years[1]; })) return;
        var oj = qo.join("");
        if (!qo.every(function (w) { return tokens.some(function (t) { return t.indexOf(w) === 0; }); }) &&
          s.model.indexOf(oj) !== 0 && s.all.indexOf(oj) !== 0) return;
        hits.push({ car: s.car, score: 2, i: s.i, senast: s.senast });
        return;
      }
      if (qw.every(function (w) { return tokens.some(function (t) { return t.indexOf(w) === 0; }); })) score = 2;
      // "iX 45" är inte början på iX4 50: en siffra i sökningen får inte sluta mitt i ett tal.
      var borjar = [s.model, s.all].some(function (t) { return t.indexOf(qj) === 0 && !(qw.length > 1 && /\d$/.test(qj) && /^\d/.test(t.slice(qj.length))); });
      if (borjar) score = Math.max(score, 2);
      var inuti = !score;
      if (!score && qj.length >= 3 && s.all.indexOf(qj) !== -1) score = 1;
      if (!score) return;
      if (s.brandWords.some(function (t) { return t.indexOf(qw[0]) === 0; })) score += 2;
      // Hela modellnamnet före början av ett annat: "e-C4" ger ë-C4 före EC40.
      var hela = s.namn.indexOf(qj) >= 0;
      if (hela) score += 4;
      var ord = hela || qw.every(function (w) { return tokens.indexOf(w) >= 0; });
      if (kap && s.kwhNamn === kap) score += 1; // "51 kWh" i själva namnet går före samma kapacitet
      hits.push({ senast: s.senast, hela: hela, ord: ord, car: s.car, score: score, i: s.i, start: borjar, inuti: inuti });
    });
    // "NIO" ska inte ge Junior: träffar mitt i ett ord visas bara när inget annat passar.
    if (hits.some(function (h) { return !h.inuti; })) hits = hits.filter(function (h) { return !h.inuti; });
    // Och i listan över alla bilar, som står i märkesordning, ska andra märken inte komma med för att ord börjar likadant.
    if (qw.length > 1 && hits.some(function (h) { return h.hela; })) {
      var marken = hits.filter(function (h) { return h.hela; }).map(function (h) { return h.car.brand; });
      hits = hits.filter(function (h) { return h.ord || marken.indexOf(h.car.brand) >= 0; });
    }
    // "EV 6" ska inte ge EV2 61 kWh: slutar sökningen på en siffra går modellnamnet före.
    if (qw.length > 1 && /^\d/.test(qw[qw.length - 1]) && hits.some(function (h) { return h.start || h.ord; })) hits = hits.filter(function (h) { return h.start || h.ord; });
    // Lika bra träffar: bilar som sålts i Sverige före dem som inte har det, sedan bilar som säljs nu med den senaste överst.
    hits.sort(function (a, b) { return b.score - a.score || (a.car.se === "nej") - (b.car.se === "nej") || b.senast - a.senast || !!b.car.popular - !!a.car.popular || a.i - b.i; });
    return hits.map(function (h) { return h.car; });
  }
  // Alla bilar som matchar sökningen, eller null om den är tom. Används av listan på bilar.html.
  // Ger hela sökningen ingen träff visas de närmaste: samma sökning utan sista ordet, tills något hittas.
  function narmast(q) {
    var w = String(q).trim().split(/\s+/), hits = [];
    while (w.length > 1 && !hits.length) { w.pop(); hits = suggest(w.join(" ")); }
    return { q: w.join(" "), hits: hits };
  }
  window.voltladdNearCars = narmast;
  window.voltladdForslag = suggest;
  window.voltladdFindCars = function (q) { return words(q).length ? suggest(q) : null; };
  function label(id) {
    for (var i = 0; i < CARS.length; i++) if (CARS[i].id === id) return window.voltladdName(CARS[i]);
    return "";
  }

  window.voltladdCarSearch = function (selectId) {
    var sel = document.getElementById(selectId);
    if (!sel) return;
    var id = selectId;
    var lbl = document.querySelector('label[for="' + id + '"]');

    var wrap = document.createElement("div");
    wrap.className = "car-search-wrap";
    var input = document.createElement("input");
    input.id = id + "-search";
    input.className = "car-search";
    input.type = "search";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", id + "-suggest");
    input.setAttribute("aria-describedby", id + "-status");
    input.placeholder = "Skriv märke eller modell, t.ex. EX30";
    input.autocomplete = "off";
    input.setAttribute("enterkeyhint", "search");
    input.spellcheck = false;
    var ul = document.createElement("ul");
    ul.id = id + "-suggest";
    ul.className = "car-suggest";
    ul.setAttribute("role", "listbox");
    ul.setAttribute("aria-label", "Förslag på bilar");
    ul.hidden = true;
    wrap.append(input, ul);
    var status = document.createElement("p");
    status.className = "hint car-search-status";
    status.id = id + "-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    sel.parentNode.insertBefore(wrap, sel);
    sel.parentNode.insertBefore(status, sel.nextSibling);
    sel.hidden = true;
    sel.setAttribute("aria-hidden", "true");
    sel.tabIndex = -1;
    if (lbl) { lbl.htmlFor = input.id; lbl.textContent = "Bilmodell"; }

    var list = [], active = -1, nara = null;
    function show() { input.value = label(sel.value); }
    function close() {
      ul.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      active = -1;
    }
    function setActive(i) {
      var items = ul.querySelectorAll('[role="option"]');
      if (!items.length) return;
      active = (i + items.length) % items.length;
      for (var k = 0; k < items.length; k++) items[k].setAttribute("aria-selected", k === active ? "true" : "false");
      input.setAttribute("aria-activedescendant", items[active].id);
      items[active].scrollIntoView({ block: "nearest" });
    }
    function open() {
      var q = input.value.trim();
      if (q && q === label(sel.value)) q = "";
      list = suggest(q);
      nara = q && !list.length ? narmast(q) : null;
      if (nara && nara.hits.length) list = nara.hits; else nara = null;
      ul.textContent = "";
      active = -1;
      input.removeAttribute("aria-activedescendant");
      if (!q || nara) {
        var head = document.createElement("li");
        head.className = "car-suggest-head";
        head.setAttribute("role", "presentation");
        head.textContent = nara ? "Ingen exakt träff. Visar " + nara.q : "Vanliga elbilar";
        ul.appendChild(head);
      }
      list.forEach(function (c, i) {
        var li = document.createElement("li");
        li.id = id + "-sug-" + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.setAttribute("data-id", c.id);
        var slug = c.brand.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
        if (LOGOS[slug]) {
          var img = document.createElement("img");
          img.className = "brand-logo" + (MONO[c.brand] ? " mono" : "");
          img.src = "marken/" + slug + ".webp";
          img.alt = "";
          img.setAttribute("aria-hidden", "true");
          img.onerror = function () { img.remove(); };
          li.appendChild(img);
        }
        var name = document.createElement("span");
        name.className = "sug-name";
        name.textContent = window.voltladdOppet(window.voltladdName(c));
        if (c.drift) name.append(Object.assign(document.createElement("small"), { textContent: c.drift }));
      if (c.se) name.append(Object.assign(document.createElement("small"), { textContent: window.voltladdSe(c) }));
        var kwh = document.createElement("span");
        kwh.className = "sug-kwh";
        kwh.textContent = c.kwh.toLocaleString("sv-SE") + " kWh" + (yearText(c) ? " · " + yearText(c) : "");
        li.append(name, kwh);
        ul.appendChild(li);
      });
      if (q && !list.length) {
        var none = document.createElement("li");
        none.className = "car-suggest-none";
        none.setAttribute("role", "presentation");
        none.textContent = "Ingen bil hittades. Prova att bara skriva märket eller modellen.";
        ul.appendChild(none);
      }
      ul.hidden = false;
      input.setAttribute("aria-expanded", "true");
      status.textContent = !q ? "" : nara ? "Ingen exakt träff. " + list.length + " förslag för " + nara.q + "." : list.length ? list.length + " förslag. Använd pil upp och ner." : "Ingen bil hittades.";
    }
    function pick(carId) {
      var ar = (input.value.match(/\b20(1\d|2\d)\b/g) || []).slice(-1)[0];
      if (ar && input.value.trim() !== label(sel.value)) sel.setAttribute("data-ar", ar); else sel.removeAttribute("data-ar"); // året man sökte på
      sel.value = carId;
      input.value = label(carId);
      close();
      status.textContent = "";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }

    input.addEventListener("focus", function () { open(); try { input.select(); } catch (e) { /* ok */ } });
    input.addEventListener("click", function () { if (ul.hidden) open(); });
    input.addEventListener("input", function (e) { e.stopPropagation(); open(); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (ul.hidden) open();
        setActive(active + (e.key === "ArrowDown" ? 1 : -1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        var typed = input.value.trim() && input.value.trim() !== label(sel.value);
        var i = active >= 0 ? active : typed && !nara && list.length ? 0 : -1;
        if (!ul.hidden && list[i]) pick(list[i].id);
      } else if (e.key === "Escape") {
        if (!ul.hidden) { e.preventDefault(); close(); }
      } else if (e.key === "Tab") {
        close();
      }
    });
    ul.addEventListener("mousedown", function (e) { e.preventDefault(); });
    ul.addEventListener("click", function (e) {
      var li = e.target.closest('[role="option"]');
      if (li) pick(li.getAttribute("data-id"));
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        close();
        if (document.activeElement !== input) { show(); status.textContent = ""; }
      }, 120);
    });
    show();
  };
})();

/* Sparar bilen som valts i en räknare, så att den gäller på alla sidor. Årsmodellen hör ihop med bilen:
 * den förra bilens år och version tas bort, annars får den nya bilen fel bild. */
window.voltladdSparaBil = function (sel) {
  try {
    var KEY = "voltladd-settings-v1", s = JSON.parse(localStorage.getItem(KEY) || "{}") || {}, ar = +sel.getAttribute("data-ar") || null;
    if (s.car !== sel.value) { s.powerVer = ""; s.carYear = null; }
    if (ar) s.carYear = ar;
    s.car = sel.value;
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch (e) { /* privat läge */ }
};

/* Säger till under fältet när ett värde inte går att räkna på, i stället för att räkna med ett annat värde.
 * Returnerar true när alla fält i formuläret duger. */
window.voltladdGiltiga = function (form) {
  var ok = true;
  Array.prototype.forEach.call(form.querySelectorAll('input[type="number"]'), function (el) {
    var v = parseFloat(String(el.value).replace(",", ".")), min = +el.min, max = +el.max, id = el.id + "-fel", fel = document.getElementById(id);
    var tal = function (x) { return x.toLocaleString("sv-SE"); };
    var text = el.disabled ? "" : !isFinite(v) ? "Fyll i ett tal." : v < min || v > max ? "Fyll i ett tal mellan " + tal(min) + " och " + tal(max) + "." : "";
    if (text) ok = false;
    if (text && !fel) {
      fel = document.createElement("small");
      fel.className = "falt-fel"; fel.id = id;
      fel.setAttribute("role", "status");
      el.closest(".input-unit").insertAdjacentElement("afterend", fel);
    }
    if (fel) { if (text) { if (fel.textContent !== text) fel.textContent = text; } else fel.remove(); }
    if (text) { el.setAttribute("aria-invalid", "true"); el.setAttribute("aria-describedby", id); }
    else { el.removeAttribute("aria-invalid"); if (el.getAttribute("aria-describedby") === id) el.removeAttribute("aria-describedby"); }
  });
  return ok;
};

/* Körsträckan (mil/månad) delas mellan alla räknare: fält med data-mil fylls i med det
 * sparade värdet, och en ändring sparas i samma inställningar som kalkylatorn använder. */
(function () {
  var KEY = "voltladd-settings-v1";
  var els = document.querySelectorAll("input[data-mil]");
  if (!els.length) return;
  var s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { /* privat läge */ }
  if (typeof s.milPerMonth === "number" && s.milPerMonth >= 0) { // noll är ett eget val
    Array.prototype.forEach.call(els, function (el) { el.value = s.milPerMonth; });
  }
  Array.prototype.forEach.call(els, function (el) {
    el.addEventListener("input", function () {
      var v = parseFloat(String(el.value).replace(",", "."));
      if (!(v >= 0)) return;
      try {
        var t = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
        t.milPerMonth = v;
        localStorage.setItem(KEY, JSON.stringify(t));
      } catch (e) { /* privat läge */ }
    });
  });
})();
