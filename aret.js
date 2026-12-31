/* Elladda – Elbilsåret 2026: vad samma laddning kostade årets billigaste och dyraste dag, och vad hela året kostade.
 * Räknar på dygnets snittpris i data/elpris.json. Använder cars.js och bilsok.js.
 * Bilen och elområdet ligger efter # i adressen, så att resultatet går att dela. */
(function () {
  "use strict";
  var AR = 2026, CARS = window.VOLTLADD_CARS, KEY = "voltladd-settings-v1", LOSS = 0.9;
  var ORT = { SE1: "Luleå", SE2: "Sundsvall", SE3: "Stockholm", SE4: "Malmö" };
  var MAN = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
  var $ = function (id) { return document.getElementById(id); };
  var find = function (id) { return CARS.filter(function (c) { return c.id === id; })[0]; };
  var saved = {}, data = null, bild = null, sel = $("ar-car");
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { /* privat läge */ }

  sel.add(new Option("Ingen bil", ""));
  CARS.forEach(function (c) { sel.add(new Option(window.voltladdName(c), c.id)); });
  var delar = decodeURIComponent(location.hash.slice(1)).split("+"), delat = delar.some(function (d) { return find(d) || ORT.hasOwnProperty(d); });
  var bil = delat ? delar.filter(find)[0] : saved.car, omr = (delat ? delar : [saved.area]).filter(function (d) { return ORT.hasOwnProperty(d); })[0] || "SE3";
  sel.value = find(bil) ? bil : "";
  window.voltladdCarSearch("ar-car");
  var falt = $("ar-car-search"), kryss = $("ar-kryss").content.firstElementChild;
  falt.after(kryss);
  document.querySelector('label[for="ar-car-search"]').textContent = "Din elbil";
  document.querySelector('input[name="ar-area"][value="' + omr + '"]').checked = true;
  function bort() { sel.value = ""; falt.value = ""; andrat(); }
  kryss.addEventListener("click", function (e) { bort(); if (!e.detail) falt.focus(); });
  falt.addEventListener("blur", function () { if (sel.value && !falt.value.trim()) bort(); });
  sel.addEventListener("change", function () { andrat(); falt.blur(); });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="ar-area"]'), function (i) { i.addEventListener("change", andrat); });
  $("ar-form").addEventListener("input", render);
  $("ar-form").addEventListener("submit", function (e) { e.preventDefault(); });
  function omrade() { return document.querySelector('input[name="ar-area"]:checked').value; }
  function andrat() {
    history.replaceState(null, "", location.pathname + location.search + "#" + (sel.value ? sel.value + "+" : "") + omrade());
    render();
  }

  var kr = function (v) { return Math.round(v).toLocaleString("sv-SE") + "\u00a0kr"; };
  var datum = function (d) { return d.getUTCDate() + " " + MAN[d.getUTCMonth()]; };
  // Årets dagar: [datum, elpris i öre inkl. moms].
  function dagar(area, ar) {
    var t0 = Date.parse(data.start + "T00:00:00Z");
    return data[area].map(function (v, i) { return [new Date(t0 + i * 864e5), v * 1.25, v]; }).filter(function (d) { return typeof d[2] === "number" && d[0].getUTCFullYear() === ar; });
  }
  var snitt = function (l) { return l.reduce(function (a, d) { return a + d[1]; }, 0) / l.length; };
  function rakna() {
    var c = find(sel.value), a = omrade(), avg = a === "SE1" ? 68 : 80, d = dagar(a, AR), f = dagar(a, AR - 1);
    var kwh = c ? c.kwh * .6 / LOSS : 40, per = function (ore) { return kwh * (ore + avg) / 100; };
    var ord = d.slice().sort(function (x, y) { return x[1] - y[1]; }), lag = ord[0], hog = ord[ord.length - 1];
    var man = MAN.map(function (m, i) { return per(snitt(d.filter(function (x) { return x[0].getUTCMonth() === i; }))); });
    // Veckans billigaste dag: sju dagar i taget från nyår.
    var veckor = [];
    for (var i = 0; i + 7 <= d.length; i += 7) veckor.push(d.slice(i, i + 7).sort(function (x, y) { return x[1] - y[1]; })[0]);
    var mil = parseFloat(String($("ar-mil").value).replace(",", ".")), arKwh = mil * 12 * (c ? c.mil : 1.8) / LOSS;
    var ar = function (ore) { return arKwh * (ore + avg) / 100; };
    return { car: c, namn: c ? window.voltladdName(c, true) : "En vanlig laddning, 40\u00a0kWh", omr: a, avg: avg, lag: per(lag[1]), lagDag: datum(lag[0]), hog: per(hog[1]), hogDag: datum(hog[0]),
      ganger: per(hog[1]) / per(lag[1]), man: man, ar: ar(snitt(d)), forra: ar(snitt(f)), vecka: ar(snitt(veckor)), mil: mil };
  }
  var ggr = function (v) { return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("sv-SE") + " gånger så dyr"; };
  function render() {
    kryss.hidden = !sel.value;
    if (!data) return;
    var ok = window.voltladdGiltiga($("ar-form")), r = rakna();
    $("ar-namn").textContent = r.namn;
    $("ar-var").textContent = (r.car ? "20 till 80\u00a0% i " : "I ") + r.omr + " " + ORT[r.omr];
    $("ar-lag").textContent = kr(r.lag); $("ar-lagdag").textContent = r.lagDag;
    $("ar-hog").textContent = kr(r.hog); $("ar-hogdag").textContent = r.hogDag;
    $("ar-ggr").textContent = "Samma laddning var " + ggr(r.ganger) + ".";
    var max = Math.max.apply(null, r.man), graf = $("ar-graf");
    graf.textContent = "";
    r.man.forEach(function (v, i) {
      var li = document.createElement("li"), s = document.createElement("i"), t = document.createElement("span"), h = document.createElement("span");
      s.style.height = "calc((100% - 1.8rem) * " + (v / max).toFixed(4) + ")"; if (v === max) li.className = "max";
      t.textContent = MAN[i][0].toUpperCase(); t.setAttribute("aria-hidden", "true");
      h.className = "visually-hidden"; h.textContent = MAN[i] + ": " + kr(v);
      li.append(s, t, h); graf.append(li);
    });
    var dyr = r.man.indexOf(max), bil = r.man.indexOf(Math.min.apply(null, r.man));
    $("ar-grafnot").textContent = "Snitt per laddning: billigast i " + MAN[bil] + ", " + kr(r.man[bil]) + ", och dyrast i " + MAN[dyr] + ", " + kr(max) + ".";
    $("ar-rader").hidden = !ok;
    if (ok) {
      var m = r.ar - r.forra, sp = r.ar - r.vecka;
      $("ar-hela").textContent = "ca " + kr(Math.round(r.ar / 10) * 10);
      $("ar-diff").textContent = "ca " + kr(Math.round(Math.abs(m) / 10) * 10) + (m >= 0 ? " mer" : " mindre");
      $("ar-vecka").textContent = "ca " + kr(Math.round(r.vecka / 10) * 10);
      $("ar-spar").textContent = "Ca " + kr(Math.round(sp / 10) * 10) + " mindre, om du laddade en gång i veckan och valde den dagen.";
    }
    bild = null;
    rita(r).then(function (b) { bild = b; }).catch(function () {});
  }

  // Bilden att dela: 1080 × 1350, samma form som ett inlägg i flödet.
  function rita(r) {
    return (document.fonts ? document.fonts.load('700 100px "Schibsted Grotesk"') : Promise.resolve()).catch(function () {}).then(function () {
      var c = document.createElement("canvas"), x = c.getContext("2d"), F = '"Schibsted Grotesk", system-ui, sans-serif', max = Math.max.apply(null, r.man);
      c.width = 1080; c.height = 1350;
      var text = function (t, px, y, storlek, farg, vikt, just) {
        x.textAlign = just || "left"; x.fillStyle = farg;
        do { x.font = (vikt || 600) + " " + storlek + "px " + F; storlek -= 2; } while (storlek > 24 && x.measureText(t).width > (px > 500 && !just ? 440 : 920));
        x.fillText(t, px, y);
      };
      x.fillStyle = "#0a3b36"; x.fillRect(0, 0, 1080, 1350);
      text("Elbilsåret " + AR, 80, 150, 58, "#7fe8d3", 700);
      text(r.namn, 80, 250, 64, "#fff", 700);
      text((r.car ? "Ladda 20 till 80 % i " : "I ") + r.omr + " " + ORT[r.omr], 80, 310, 38, "#a9cdc6", 500);
      [["Billigaste dagen", r.lag, r.lagDag, 80, "#7fe8d3"], ["Dyraste dagen", r.hog, r.hogDag, 560, "#ffb4a2"]].forEach(function (k) {
        var y = 430;
        text(k[0], k[3], y, 36, "#a9cdc6", 500);
        x.textAlign = "left"; x.fillStyle = k[4]; x.font = "700 " + (k[1] >= 1000 ? 100 : 130) + "px " + F; x.fillText(kr(k[1]), k[3], y + 130);
        text(k[2], k[3], y + 190, 40, "#fff", 600);
      });
      text("Samma laddning var " + ggr(r.ganger) + ".", 80, 760, 52, "#fff", 700);
      r.man.forEach(function (v, i) {
        var h = v / max * 300, px = 80 + i * 78;
        x.fillStyle = v === max ? "#ffb4a2" : "#2f7d72"; x.beginPath();
        if (x.roundRect) x.roundRect(px, 1150 - h, 62, h, 10); else x.rect(px, 1150 - h, 62, h);
        x.fill();
        text(MAN[i][0].toUpperCase(), px + 31, 1195, 30, "#a9cdc6", 500, "center");
      });
      text("Elladda.nu", 80, 1290, 48, "#fff", 700);
      text("Dygnets snittpris + " + r.avg + " öre i avgifter", 1000, 1288, 28, "#a9cdc6", 500, "right");
      return new Promise(function (ja, nej) { c.toBlob(function (b) { if (b) ja(b); else nej(new Error("ingen bild")); }, "image/png"); });
    });
  }
  function lank() { return "https://www.elladda.nu/elbilsaret-" + AR + "#" + (sel.value ? sel.value + "+" : "") + omrade(); }
  function sag(t) { $("ar-delat").textContent = t; }
  $("ar-dela").addEventListener("click", function () {
    if (!bild) { sag("Bilden är inte klar än. Försök igen."); return; }
    var fil = window.File && new File([bild], "elbilsaret-" + AR + ".png", { type: "image/png" });
    if (fil && navigator.canShare && navigator.canShare({ files: [fil] })) { navigator.share({ files: [fil] }).catch(function () {}); return; }
    var a = document.createElement("a"), u = URL.createObjectURL(bild);
    a.href = u; a.download = "elbilsaret-" + AR + ".png"; document.body.append(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 5000);
    sag("Bilden är sparad.");
  });
  $("ar-lank").addEventListener("click", function () {
    if (navigator.clipboard) navigator.clipboard.writeText(lank()).then(function () { sag("Länken är kopierad."); }, function () { sag(lank()); }); else sag(lank());
  });

  fetch("data/elpris.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
    data = d; render(); $("ar-ut").hidden = false; $("ar-laddar").hidden = true;
  }).catch(function () { $("ar-laddar").textContent = "Elpriserna kunde inte hämtas just nu. Ladda om sidan om en stund."; });
  render();
})();
