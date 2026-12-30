/* Elladda – karta över laddstationer nära dig.
 * Kartan: Apple Kartor (MapKit JS). Går den inte att visa används reservkartan:
 * MapLibre GL (vendor/maplibre) med kartstilar från OpenFreeMap
 * (© OpenMapTiles, data © OpenStreetMap-bidragsgivare).
 * Laddstationerna: data/laddstationer.json, som scripts/laddstationer.js hämtar
 * från OpenStreetMap varje vecka. Avstånden räknas i besökarens webbläsare,
 * så positionen skickas aldrig någonstans. Ortsökning: OpenStreetMaps Nominatim.
 */
(function () {
  "use strict";

  var NOMINATIM = "https://nominatim.openstreetmap.org/search";
  // Kartan följer sidans ljusa eller mörka läge.
  var root = document.documentElement;
  function dark() { return root.getAttribute("data-theme") === "dark"; }
  function styleUrl() { return "https://tiles.openfreemap.org/styles/" + (dark() ? "dark" : "liberty"); }
  var COLOR = { fast: "#c2410c", slow: "#0f766e" }; // snabbladdare orange, så att de inte förväxlas med din blå position
  var MAX_LIST = 25, FIRST_LIST = 10; // de 10 närmaste visas, resten efter "Visa fler"

  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $("ls-status");
  var listEl = $("ls-list");
  var fastEl = $("ls-fast");
  var hereBtn = $("ls-here");

  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle("error", !!isError);
  }

  var all = [];
  var origin = null;      // punkten listan sorteras efter (besökaren, en sökt ort eller kartans mitt)
  var originKind = "";    // "me", "place" eller "map"
  var originName = "";    // ortens namn när originKind är "place"
  var me = null;          // besökarens position, om den delats: avstånden räknas härifrån
  var karta = null;       // kartan som visas, Apples eller reserven: uppdatera, visaRuta, stang, plats, flytta, passa och mitt
  var map = null;         // reservkartan (MapLibre)
  var mapReady = null;    // löfte som blir klart när kartan skapats (laddas först när den behövs)
  var meMarker = null;
  var popup = null;

  // ---------- Hjälpfunktioner ----------

  function km(a, b) {
    var toRad = Math.PI / 180;
    var dLat = (b[0] - a[0]) * toRad, dLon = (b[1] - a[1]) * toRad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a[0] * toRad) * Math.cos(b[0] * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  function fmtKm(d) {
    if (d < 1) return Math.max(10, Math.round(d * 100) * 10) + " m";
    if (d >= 1000) return Math.round(d).toLocaleString("sv-SE") + " km";
    return d.toFixed(d < 10 ? 1 : 0).replace(".", ",") + " km";
  }

  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function lngLat(pos) { return [pos[1], pos[0]]; }

  function directions(s) {
    return "https://www.google.com/maps/dir/?api=1&destination=" + s.pos[0] + "," + s.pos[1];
  }

  function infoText(s) {
    var info = [];
    if (s.operator) info.push(s.operator);
    if (s.sockets) info.push(s.sockets);
    if (s.extra) info.push(s.extra);
    return info.join(" · ");
  }

  // Avstånd som visas: från besökarens position om den är känd, annars från punkten man sökte på.
  function distText(s) {
    if (me) return fmtKm(km(me, s.pos)) + " från dig";
    if (!origin) return "";
    return fmtKm(km(origin, s.pos)) + (originKind === "place" ? " från " + originName : " från kartans mitt");
  }

  // Snabbladdare där effekten på snabbuttaget saknas: siffran gäller det vanliga uttaget bredvid, så den visas bara där.
  var SNABB = /CCS|CHAdeMO|Tesla/, SNABB_KW = /(CCS|CHAdeMO|Tesla)\)? \(\d/;
  function kwText(s) {
    if (s.fast && SNABB.test(s.sockets) && !SNABB_KW.test(s.sockets) && !/upp till /.test(s.sockets)) return "";
    return s.maxKw ? (s.maxKw >= 10 ? Math.round(s.maxKw) : String(s.maxKw).replace(".", ",")) + " kW" : "";
  }

  // Uppgifter i källan som inte kan stämma, eller som är lätta att missförstå.
  function rimlig(s) {
    // Ett vanligt vägguttag ger högst 3,7 kW (230 V och 16 A): en högre siffra visas inte.
    var fel = false;
    s.sockets = s.sockets.split(", ").map(function (x) {
      var m = /^(.*Vanligt eluttag) \(([\d,]+) kW\)$/.exec(x);
      if (!m || parseFloat(m[2].replace(",", ".")) <= 3.7) return x;
      fel = true;
      return m[1];
    }).join(", ");
    if (fel) s.maxKw = Math.max.apply(null, [0].concat((s.sockets.match(/[\d,]+(?= kW)/g) || []).map(function (x) { return parseFloat(x.replace(",", ".")); })));
    // Så hög effekt finns inte i Typ 2, men källan säger inte vilken kontakt det är.
    if (s.fast && /Typ 2/.test(s.sockets) && !SNABB.test(s.sockets)) s.extra = "Kontakt för snabbladdning ej bekräftad" + (s.extra ? " · " + s.extra : "");
    if (s.fast && SNABB.test(s.sockets) && !kwText(s)) s.extra = "Snabbladdarens effekt okänd" + (s.extra ? " · " + s.extra : "");
    return s;
  }

  function popupHtml(s) {
    var d = distText(s);
    return '<div class="ls-pop">' +
      '<span class="ls-pop-kind ' + (s.fast ? "fast" : "slow") + '">' + (s.fast ? "Snabbladdare" : "Laddare") + (kwText(s) ? " · " + kwText(s) : "") + "</span>" +
      "<strong>" + esc(s.name) + "</strong>" +
      (d ? '<span class="ls-pop-dist">' + esc(d) + "</span>" : "") +
      (infoText(s) ? "<p>" + esc(infoText(s)) + "</p>" : "") +
      '<a class="ls-pop-dir" href="' + directions(s) + '" target="_blank" rel="noopener">Vägbeskrivning ↗</a></div>';
  }

  function visible() {
    return all.filter(function (s) { return !fastEl.checked || s.fast; });
  }

  // ---------- Kartan ----------

  // Rund ikon med blixt, ritad i webbläsaren (skarp även på retinaskärmar).
  function boltIcon(color, size) {
    var r = 2, c = document.createElement("canvas");
    c.width = c.height = size * r;
    var x = c.getContext("2d");
    x.scale(r, r);
    var m = size / 2;
    x.shadowColor = "rgba(0,0,0,.28)";
    x.shadowBlur = 3;
    x.shadowOffsetY = 1;
    x.beginPath();
    x.arc(m, m, m - 3, 0, Math.PI * 2);
    x.fillStyle = "#fff";
    x.fill();
    x.shadowColor = "transparent";
    x.beginPath();
    x.arc(m, m, m - 5, 0, Math.PI * 2);
    x.fillStyle = color;
    x.fill();
    var s = (size - 10) / 24;
    x.save();
    x.translate(5, 5);
    x.scale(s, s);
    x.beginPath();
    x.moveTo(13.5, 3); x.lineTo(6, 13.5); x.lineTo(11.2, 13.5); x.lineTo(10.2, 21);
    x.lineTo(18, 10.2); x.lineTo(12.8, 10.2); x.closePath();
    x.fillStyle = "#fff";
    x.fill();
    x.restore();
    return { width: size * r, height: size * r, data: x.getImageData(0, 0, size * r, size * r).data };
  }

  function geojson() {
    return {
      type: "FeatureCollection",
      features: visible().map(function (s) {
        return { type: "Feature", properties: { i: s.i, fast: s.fast ? 1 : 0 }, geometry: { type: "Point", coordinates: lngLat(s.pos) } };
      })
    };
  }

  function addLayers() {
    if (!map || map.getSource("ls")) return;
    if (!map.hasImage("ls-fast")) map.addImage("ls-fast", boltIcon(COLOR.fast, 30), { pixelRatio: 2 });
    if (!map.hasImage("ls-slow")) map.addImage("ls-slow", boltIcon(COLOR.slow, 26), { pixelRatio: 2 });
    map.addSource("ls", {
      type: "geojson",
      data: geojson(),
      cluster: true,
      clusterRadius: 42,
      clusterMaxZoom: 12,
      clusterProperties: { fast: ["+", ["get", "fast"]] }
    });
    map.addLayer({
      id: "ls-cluster",
      type: "circle",
      source: "ls",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": COLOR.slow,
        "circle-radius": ["step", ["get", "point_count"], 15, 10, 18, 50, 22, 200, 27],
        "circle-stroke-width": 3,
        "circle-stroke-color": "#fff",
        "circle-opacity": 0.95
      }
    });
    map.addLayer({
      id: "ls-cluster-count",
      type: "symbol",
      source: "ls",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["to-string", ["get", "point_count"]], // "1043" i stället för engelska "1k"
        "text-font": ["Noto Sans Bold"],
        "text-size": ["step", ["get", "point_count"], 13, 1000, 12],
        "text-allow-overlap": true
      },
      paint: { "text-color": "#fff" }
    });
    map.addLayer({
      id: "ls-point",
      type: "symbol",
      source: "ls",
      filter: ["!", ["has", "point_count"]],
      layout: {
        "icon-image": ["case", ["==", ["get", "fast"], 1], "ls-fast", "ls-slow"],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "symbol-sort-key": ["get", "fast"]
      }
    });
  }

  // Svenska namn på orter, länder och vatten, och färre ikoner (hållplatser, butiker)
  // så att laddstationerna syns tydligt. Reliefskuggningen (ett extra bildlager)
  // tas bort – den kostade mest att rita på mobiler. Stilen ändras innan kartan ritas första
  // gången – att ändra lagren efteråt får kartan att räkna om alla rutor en gång till.
  var SV_NAME = ["coalesce", ["get", "name:sv"], ["get", "name:latin"], ["get", "name"]];
  function tidyStyle(prev, style) {
    style.layers = style.layers.filter(function (l) { return !/^poi_(r\d+|transit)$/.test(l.id) && l.type !== "raster"; });
    delete style.sources.ne2_shaded;
    style.layers.forEach(function (l) {
      var tf = l.layout && l.layout["text-field"];
      if (tf && JSON.stringify(tf).indexOf("name") !== -1 && JSON.stringify(tf).indexOf("\"ref\"") === -1) {
        l.layout["text-field"] = SV_NAME;
      }
    });
    if (/dark/i.test(style.name || "") || dark()) darkColors(style);
    return style;
  }

  // Den mörka kartstilen är nästan helt svart och svår att läsa. Här får land, vatten, skog och vägar
  // egna dämpade färger och namnen blir ljusare. Lager som inte finns i listan lämnas som de är.
  var DARK = {
    background: "#2a2a2c", water: "#17222c", waterway: "#17222c", landcover_ice_shelf: "#2a2a2c", landcover_glacier: "#333336",
    landuse_residential: "#323235", landcover_wood: "#26302a", landuse_park: "#26332b", building: "#38383b",
    "aeroway-area": "#323235", "aeroway-taxiway": "#434347", "aeroway-runway": "#434347", "aeroway-runway-casing": "#323235",
    road_area_pier: "#2a2a2c", road_pier: "#2a2a2c", highway_path: "#434347", highway_minor: "#434347",
    highway_major_casing: "#2a2a2c", highway_major_inner: "#535358", highway_major_subtle: "#48484c",
    highway_motorway_casing: "#2a2a2c", highway_motorway_inner: "#66666c", highway_motorway_subtle: "#55555a",
    railway: "#3e3e42", railway_minor: "#3e3e42", railway_transit: "#3e3e42",
    railway_dashline: "#343437", railway_minor_dashline: "#343437", railway_transit_dashline: "#343437",
    boundary_state: "#4c4c50", "boundary_country_z0-4": "#66666c", "boundary_country_z5-": "#66666c"
  };
  function darkColors(style) {
    style.layers.forEach(function (l) {
      var p = l.paint = l.paint || {}, c = DARK[l.id];
      if (c && l.type === "background") p["background-color"] = c;
      if (c && l.type === "fill") { p["fill-color"] = c; delete p["fill-pattern"]; delete p["fill-outline-color"]; }
      if (c && l.type === "line") p["line-color"] = c;
      if (l.type === "symbol" && p["text-color"]) {
        p["text-color"] = l.id === "water_name" ? "#7f9bb0" : /^highway/.test(l.id) ? "#a1a1a6" : "#d6d6da";
        p["text-halo-color"] = l.id === "water_name" ? "#17222c" : "#1f1f21";
      }
    });
  }

  function refreshMapData() {
    var src = map && map.getSource("ls");
    if (src) src.setData(geojson());
    else if (map && all.length) {
      if (map.isStyleLoaded()) addLayers();
      else map.once("load", addLayers);
    }
  }

  function openPopup(s) {
    if (!map) return;
    if (popup) popup.remove();
    popup = new maplibregl.Popup({ offset: 16, maxWidth: Math.min(290, map.getContainer().clientWidth - 40) + "px", focusAfterOpen: false })
      .setLngLat(lngLat(s.pos))
      .setHTML(popupHtml(s))
      .addTo(map);
    // Varken rutan eller stationen får hamna utanför kartans överkant.
    var top = Math.min(popup.getElement().getBoundingClientRect().top,
      map.getContainer().getBoundingClientRect().top + map.project(lngLat(s.pos)).y - 16);
    var over = $("ls-map").getBoundingClientRect().top + 8 - top;
    if (over > 0) map.panBy([0, -over], { duration: 300 });
  }

  var moved = false;
  var busy = false;

  function initMap() {
    if (!window.maplibregl) throw new Error("ingen MapLibre");
    map = new maplibregl.Map({
      container: "ls-map",
      // Skärmar med tät pixeltäthet (3x) får 2x: knappt synlig skillnad men mycket mindre att rita.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      center: [16.5, 62.3],
      zoom: 3.9,
      minZoom: 3,
      maxZoom: 18,
      maxBounds: [[-5, 50], [40, 72]],
      attributionControl: false,
      cooperativeGestures: false,
      dragRotate: false,
      pitchWithRotate: false,
      locale: {
        "NavigationControl.ZoomIn": "Zooma in",
        "NavigationControl.ZoomOut": "Zooma ut",
        "NavigationControl.ResetBearing": "Återställ till norr",
        "AttributionControl.ToggleAttribution": "Visa källor för kartan",
        "AttributionControl.MapFeedback": "Ge återkoppling om kartan",
        "Popup.Close": "Stäng"
      }
    });
    var m = map, shown = false;
    // Når kartans stil inte fram visas ett felmeddelande med knapp i stället för en tom ruta.
    m.once("style.load", function () { shown = true; });
    m.on("error", function () { if (!shown && map === m) { mapFailed(); setTimeout(function () { m.remove(); });  } });
    map.setStyle(styleUrl(), { transformStyle: tidyStyle });
    // Byter man utseende i menyn byter kartan också. Laddstationerna läggs till igen i "style.load".
    var wasDark = dark();
    new MutationObserver(function () {
      if (map !== m || dark() === wasDark) return;
      wasDark = dark();
      map.setStyle(styleUrl(), { diff: false, transformStyle: tidyStyle });
    }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
    map.scrollZoom.disable();
    // Scrollhjulet zoomar först när man klickat i kartan, så att sidan går att scrolla förbi.
    map.on("click", function () { map.scrollZoom.enable(); });
    map.getContainer().addEventListener("mouseleave", function () { map.scrollZoom.disable(); });

    map.on("style.load", function () {
      if (all.length) addLayers();
    });
    // Källrutan visas hopfälld som en (i)-knapp, som i kartappar.
    map.once("load", function () {
      var a = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
      if (a) a.classList.remove("maplibregl-compact-show");
    });

    map.on("click", "ls-cluster", function (e) {
      var f = e.features[0];
      map.getSource("ls").getClusterExpansionZoom(f.properties.cluster_id).then(function (z) {
        moved = true;
        map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.3, 16), duration: 500 });
      });
    });
    map.on("click", "ls-point", function (e) {
      var s = all[e.features[0].properties.i];
      if (s) openPopup(s);
    });
    ["ls-cluster", "ls-point"].forEach(function (id) {
      map.on("mouseenter", id, function () { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, function () { map.getCanvas().style.cursor = ""; });
    });

    // "Visa närmaste här" visas när besökaren själv flyttat eller zoomat kartan.
    map.on("movestart", function (e) { if (e.originalEvent && !busy) moved = true; });
    map.on("moveend", function () {
      if (!busy && moved && origin) hereBtn.hidden = map.getZoom() < 9;
    });
    if (me) placeMe();
    return {
      uppdatera: refreshMapData,
      visaRuta: openPopup,
      stang: function () { if (popup) popup.remove(); },
      plats: placeMe,
      flytta: function (s) { map.jumpTo({ center: lngLat(s.pos), zoom: Math.max(map.getZoom(), 15) }); },
      passa: function (punkter, klar) {
        var b = new maplibregl.LngLatBounds(lngLat(punkter[0]), lngLat(punkter[0]));
        punkter.forEach(function (p) { b.extend(lngLat(p)); });
        map.fitBounds(b, { padding: { top: 60, bottom: 60, left: 40, right: 40 }, maxZoom: 15, duration: 900 });
        map.once("moveend", klar);
      },
      mitt: function () { var c = map.getCenter(); return [c.lat, c.lng]; }
    };
  }

  // ---------- Apple Kartor ----------

  // Samma färger som i appen. Snabbladdare är orange, så att de inte förväxlas med din blå plats.
  function nalFarg(fast) { return fast ? "#c2410c" : dark() ? "#30d158" : "#249144"; }

  // Blixten i nålarna, ritad i webbläsaren.
  function blixt(farg) {
    var ut = {};
    [1, 2, 3].forEach(function (r) {
      var c = document.createElement("canvas"), x = c.getContext("2d");
      c.width = c.height = 20 * r;
      x.scale(20 * r / 24, 20 * r / 24);
      x.fillStyle = farg;
      x.fill(new Path2D("M13.9 1.5 5 13.6h5.9L9.6 22.5 19 9.9h-6.1z"));
      ut[r] = c.toDataURL();
    });
    return ut;
  }

  // Stationer som hamnar nära varandra på skärmen blir en grupp, på samma sätt som i appen (StationGroups.swift).
  // Räknas ut en gång per zoomnivå, så att grupperna ligger still när man drar i kartan.
  function grupper(punkter, radie) {
    var ruta = function (x, y) { return x + ":" + y; }, rutor = {}, nara = {}, tagna = {}, ut = [];
    punkter.forEach(function (p, i) { var k = ruta(Math.floor(p.x / radie), Math.floor(p.y / radie)); (rutor[k] = rutor[k] || []).push(i); });
    var runt = function (t, x, y, f) {
      var cx = Math.floor(x / radie), cy = Math.floor(y / radie);
      for (var a = cx - 1; a <= cx + 1; a++) for (var b = cy - 1; b <= cy + 1; b++) (t[ruta(a, b)] || []).forEach(f);
    };
    punkter.forEach(function (p, i) {
      if (tagna[i]) return;
      var med = [], x = 0, y = 0, slaIhop = null;
      runt(rutor, p.x, p.y, function (j) {
        var q = punkter[j];
        if (!tagna[j] && Math.hypot(q.x - p.x, q.y - p.y) < radie) { tagna[j] = true; med.push(q); x += q.x; y += q.y; }
      });
      x /= med.length; y /= med.length;
      // Hamnar mitten för nära en annan grupp slås de ihop, annars täcker nålarna varandra.
      runt(nara, x, y, function (g) { if (Math.hypot(g.x - x, g.y - y) < radie * 0.6) slaIhop = g; });
      if (slaIhop) { slaIhop.med = slaIhop.med.concat(med); return; }
      var g = { x: x, y: y, med: med }, k = ruta(Math.floor(x / radie), Math.floor(y / radie));
      (nara[k] = nara[k] || []).push(g);
      ut.push(g);
    });
    return ut;
  }

  function appleKarta(el) {
    var mk = window.mapkit, koord = function (p) { return new mk.Coordinate(p[0], p[1]); };
    var ram = document.createElement("div"), kort = document.createElement("div");
    ram.className = "ls-apple";
    kort.className = "ls-kort";
    kort.hidden = true;
    el.append(ram, kort);
    var m = new mk.Map(ram, {
      mapType: mk.Map.MapTypes.MutedStandard, // dämpade färger och inga butiker, så att laddstationerna syns tydligt
      colorScheme: dark() ? "dark" : "light",
      showsPointsOfInterest: false,
      showsMapTypeControl: false,
      showsUserLocationControl: false,
      showsCompass: mk.FeatureVisibility.Hidden,
      isRotationEnabled: false
    });
    var utsnitt = function (lat, lng, dLat, dLng) { return new mk.CoordinateRegion(koord([lat, lng]), new mk.CoordinateSpan(dLat, dLng)); };
    m.region = utsnitt(62.3, 16.8, 15, 14);
    m.cameraBoundary = utsnitt(62, 17, 20, 34);

    var punkter = [], nivaer = {}, visade = {}, ritat = null, jag = null, vald = null, vantar = false, egen = 0;
    var glyf = { ljus: blixt("#fff"), mork: blixt("#04210c") };

    function nal(g, nyckel) {
      var fast = g.med.every(function (p) { return p.s.fast; }), ensam = g.med.length === 1;
      var glyffarg = !fast && dark() ? "#04210c" : "#fff";
      var c = new mk.MapPoint(g.x, g.y).toCoordinate();
      var val = {
        color: nalFarg(fast), glyphColor: glyffarg, animates: false, calloutEnabled: false, displayPriority: 1000,
        titleVisibility: ensam ? mk.FeatureVisibility.Adaptive : mk.FeatureVisibility.Hidden,
        title: ensam ? g.med[0].s.name : g.med.length + " laddstationer",
        accessibilityLabel: ensam ? g.med[0].s.name + ", " + (fast ? "snabbladdare" : "laddare") : g.med.length + " laddstationer"
      };
      if (ensam) val.glyphImage = glyffarg === "#fff" ? glyf.ljus : glyf.mork;
      else val.glyphText = String(g.med.length);
      var a = new mk.MarkerAnnotation(ensam ? koord(g.med[0].s.pos) : c, val);
      a.data = { g: g, nyckel: nyckel };
      a.addEventListener("select", function () {
        if (ensam) { visaKort(g.med[0].s); return; }
        setTimeout(function () { m.selectedAnnotation = null; zooma(g); });
      });
      a.addEventListener("deselect", function () { if (ensam && vald === g.med[0].s && visade[nyckel] === a && !egen) stang(); });
      return a;
    }

    // Lägger ut det som syns och lite runt om. Bara skillnaden ändras, så att nålarna inte blinkar.
    function rita() {
      var r = m.visibleMapRect, bredd = ram.clientWidth;
      if (!punkter.length || !bredd || !(r.size.width > 0)) return;
      var niva = Math.floor(Math.log2(r.size.width / bredd));
      var x0 = r.origin.x, y0 = r.origin.y, x1 = x0 + r.size.width, y1 = y0 + r.size.height;
      if (ritat && ritat.niva === niva && ritat.x0 <= x0 && ritat.y0 <= y0 && ritat.x1 >= x1 && ritat.y1 >= y1) return;
      var dx = r.size.width / 2, dy = r.size.height / 2;
      ritat = { niva: niva, x0: x0 - dx, y0: y0 - dy, x1: x1 + dx, y1: y1 + dy };
      var alla = nivaer[niva] = nivaer[niva] || grupper(punkter, Math.pow(2, niva) * 88), vill = {}, nya = [], bort = [];
      alla.forEach(function (g) {
        if (g.x < ritat.x0 || g.x > ritat.x1 || g.y < ritat.y0 || g.y > ritat.y1) return;
        vill[g.med.length === 1 ? "s" + g.med[0].s.i : niva + " " + g.med.length + " " + g.med[0].s.i] = g;
      });
      Object.keys(visade).forEach(function (k) { if (!vill[k]) { bort.push(visade[k]); delete visade[k]; } });
      Object.keys(vill).forEach(function (k) { if (!visade[k]) nya.push(visade[k] = nal(vill[k], k)); });
      egen++;
      if (bort.length) m.removeAnnotations(bort);
      if (nya.length) m.addAnnotations(nya);
      egen--;
      markera();
    }
    function markera() {
      var a = vald && visade["s" + vald.i];
      if (a && m.selectedAnnotation !== a) m.selectedAnnotation = a;
    }
    function snart() {
      if (vantar) return;
      vantar = true;
      requestAnimationFrame(function () { vantar = false; if (karta && karta.apple) rita(); });
    }
    function borja() {
      egen++;
      m.removeAnnotations(Object.keys(visade).map(function (k) { return visade[k]; }));
      egen--;
      visade = {}; nivaer = {}; ritat = null;
      punkter = visible().map(function (s) { var p = koord(s.pos).toMapPoint(); return { x: p.x, y: p.y, s: s }; });
      rita();
    }

    function ruta(lista, luft) {
      var x = lista.map(function (p) { return p[0]; }), y = lista.map(function (p) { return p[1]; });
      var a = Math.min.apply(null, x), b = Math.max.apply(null, x), c = Math.min.apply(null, y), d = Math.max.apply(null, y);
      return utsnitt((a + b) / 2, (c + d) / 2, Math.max((b - a) * luft, 0.004), Math.max((d - c) * luft, 0.008));
    }
    var mjukt = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    function zooma(g) {
      moved = true;
      var till = ruta(g.med.map(function (p) { return p.s.pos; }), 1.5), nu = m.region.span;
      // Nästan samma ställe: visa den närmaste och låt listan visa resten.
      if (nu.latitudeDelta <= 0.0045) { visaKort(g.med[0].s, g.med); return; }
      m.setRegionAnimated(till, mjukt);
    }

    // Rutan med uppgifter ligger längst ner i kartan, ovanför Apples logotyp som alltid ska synas.
    function visaKort(s, flera) {
      vald = s;
      kort.innerHTML = '<button type="button" class="ls-kort-stang" aria-label="Stäng"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button>' +
        (flera || [{ s: s }]).map(function (p) { return popupHtml(p.s); }).join("");
      kort.hidden = false;
      kort.scrollTop = 0;
      kort.firstChild.addEventListener("click", stang);
      hereBtn.hidden = true;
      markera();
      // Nålen får inte hamna bakom rutan eller utanför kartan.
      var p = m.convertCoordinateToPointOnPage(koord(s.pos)), yta = ram.getBoundingClientRect(), x = p.x - scrollX - yta.left, y = p.y - scrollY - yta.top;
      var plats = kort.offsetTop, vid = kort.offsetLeft + kort.offsetWidth;
      if (y < 60 || y > yta.height - 30 || x < 20 || x > yta.width - 20 || (x < vid + 20 && y > plats - 14)) {
        var mal = Math.max(62, Math.min(plats - 24, yta.height / 2)), nyttX = Math.max(40, Math.min(yta.width - 40, x));
        m.setCenterAnimated(m.convertPointOnPageToCoordinate(new DOMPoint(yta.left + scrollX + yta.width / 2 + x - nyttX, yta.top + scrollY + yta.height / 2 + y - mal)), mjukt);
      }
    }
    function stang() {
      vald = null;
      kort.hidden = true;
      if (m.selectedAnnotation) m.selectedAnnotation = null;
    }
    ram.addEventListener("keydown", function (e) { if (e.key === "Escape") stang(); });
    m.addEventListener("single-tap", function () { setTimeout(function () { if (!m.selectedAnnotation) stang(); }); });

    m.addEventListener("region-change-end", function () {
      rita();
      if (!busy && moved && origin && kort.hidden) hereBtn.hidden = m.region.span.latitudeDelta > 0.8;
    });
    ["scroll-start", "zoom-start"].forEach(function (n) { m.addEventListener(n, function () { if (!busy) moved = true; }); });
    // Medan man drar och zoomar fylls nålarna på, högst en gång per bildruta.
    ["pointermove", "touchmove", "wheel"].forEach(function (n) { ram.addEventListener(n, snart, { passive: true }); });

    // Scrollhjulet zoomar först när man klickat i kartan, så att sidan går att scrolla förbi.
    var hjul = false;
    ram.addEventListener("wheel", function (e) { if (!hjul && !e.ctrlKey) e.stopPropagation(); }, { capture: true, passive: true });
    ram.addEventListener("click", function () { hjul = true; });
    ram.addEventListener("mouseleave", function () { hjul = false; });

    // Byter man utseende i menyn byter kartan också.
    var varMork = dark();
    var obs = new MutationObserver(function () {
      if (dark() === varMork) return;
      varMork = dark();
      m.colorScheme = varMork ? "dark" : "light";
      borja();
    });
    obs.observe(root, { attributes: true, attributeFilter: ["data-theme"] });

    var k = {
      apple: true,
      uppdatera: borja,
      visaRuta: function (s) { visaKort(s); },
      stang: stang,
      plats: function () {
        if (jag) m.removeAnnotation(jag);
        jag = new mk.Annotation(koord(me), function () {
          var d = document.createElement("div");
          d.className = "ls-me";
          return d;
        }, { title: "Din position", calloutEnabled: false, enabled: false, displayPriority: 1000, accessibilityLabel: "Din position", anchorOffset: new DOMPoint(0, -9) });
        m.addAnnotation(jag);
      },
      flytta: function (s) { m.region = utsnitt(s.pos[0], s.pos[1], 0.008, 0.012); },
      passa: function (lista, klar) {
        m.setRegionAnimated(ruta(lista, 1.4), mjukt);
        setTimeout(klar, 1200);
      },
      mitt: function () { return [m.center.latitude, m.center.longitude]; },
      bort: function () { obs.disconnect(); hereBtn.hidden = true; try { m.destroy(); } catch (e) { /* redan borta */ } }
    };
    karta = k;
    if (me) k.plats();
    if (all.length) borja();
    return k;
  }

  // Hämtar Apples kartskript. Nyckeln gäller bara www.elladda.nu, så på andra adresser visas reservkartan direkt.
  function laddaApple(el) {
    var nyckel = el.getAttribute("data-apple");
    if (!nyckel || location.hostname !== "www.elladda.nu") return Promise.reject(new Error("ingen nyckel här"));
    return new Promise(function (resolve, reject) {
      var klocka = setTimeout(function () { reject(new Error("Apple Kartor svarade inte")); }, 8000);
      var startad = false;
      window.elladdaKarta = function () {
        mapkit.addEventListener("configuration-change", function (e) {
          if (e.status !== "Initialized" || startad) return;
          startad = true;
          clearTimeout(klocka);
          resolve();
        });
        // Fel nyckel eller för många visningar: byt till reservkartan, även om Apples redan visas.
        mapkit.addEventListener("error", function (e) {
          clearTimeout(klocka);
          reject(new Error(e.status));
          if (karta && karta.apple) { karta.bort(); karta = null; mapReady = startaReserv(el); mapReady.catch(function () {}); }
        });
        mapkit.init({ authorizationCallback: function (klar) { klar(nyckel); }, language: "sv" });
      };
      var sc = document.createElement("script");
      sc.src = "https://cdn.apple-mapkit.com/mk/5.x.x/mapkit.core.js";
      sc.crossOrigin = "anonymous";
      sc.async = true;
      sc.setAttribute("data-callback", "elladdaKarta");
      sc.setAttribute("data-libraries", "map,annotations");
      sc.onerror = function () { clearTimeout(klocka); reject(new Error("Apple Kartor gick inte att hämta")); };
      document.body.appendChild(sc);
    });
  }

  // Kartbiblioteket (ca 1 MB) och kartan laddas först när kartan syns på skärmen
  // eller när besökaren söker. Då går sidan snabbt att använda även på enklare
  // mobiler, och listan med närmaste laddare fungerar utan att vänta på kartan.
  function mapFailed() {
    var el = $("ls-map"), p = document.createElement("p"), b = document.createElement("button");
    map = null;
    karta = null;
    mapReady = null;
    document.body.classList.add("ls-utan-karta"); // döljer "Visa på kartan" i listan
    el.className = "ls-map ls-map-off";
    var grafik = false;
    try { var c = document.createElement("canvas"); grafik = !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { /* saknas */ }
    p.textContent = grafik ? "Kartan kan inte visas just nu, men listan med närmaste laddstationer fungerar." :
      "Kartan behöver grafikstödet WebGL, som saknas eller är avstängt i din webbläsare. Listan med närmaste laddstationer fungerar ändå.";
    b.type = "button";
    b.className = "btn";
    b.textContent = "Försök igen";
    b.addEventListener("click", function () { ensureMap(); });
    el.textContent = "";
    el.append(p, b);
  }

  function visaYta(el) {
    el.textContent = "";
    el.classList.remove("ls-map-off");
    document.body.classList.remove("ls-utan-karta");
  }

  function startaReserv(el) {
    el.className = "ls-map ls-map-off";
    el.textContent = "Laddar kartan …";
    document.body.classList.remove("ls-med-apple");
    if (!document.querySelector("link[data-reserv]")) {
      var css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = el.getAttribute("data-css");
      css.setAttribute("data-reserv", "");
      document.head.insertBefore(css, document.head.querySelector('link[rel="stylesheet"]'));
    }
    return new Promise(function (resolve, reject) {
      if (window.maplibregl) return resolve();
      var sc = document.createElement("script");
      sc.src = el.getAttribute("data-lib");
      sc.onload = resolve;
      sc.onerror = reject;
      document.body.appendChild(sc);
    }).then(function () {
      visaYta(el);
      karta = initMap(); // lagren läggs till i "style.load" när stilen är klar
      return karta;
    }).catch(function (e) {
      mapFailed();
      throw e;
    });
  }

  var utanApple = false;
  function ensureMap() {
    if (mapReady) return mapReady;
    var el = $("ls-map");
    el.textContent = "Laddar kartan …";
    var p = mapReady = (utanApple ? Promise.reject() : laddaApple(el)).then(function () {
      visaYta(el);
      document.body.classList.add("ls-med-apple");
      return appleKarta(el);
    }).catch(function () {
      utanApple = true;
      if (karta && karta.bort) karta.bort();
      karta = null;
      return startaReserv(el);
    });
    p.catch(function () {});
    return p;
  }

  (function watchMap() {
    var el = $("ls-map");
    if (!("IntersectionObserver" in window)) { ensureMap(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) {
        io.disconnect();
        ensureMap();
      }
    }, { threshold: 0.25 });
    io.observe(el);
  })();

  // ---------- Data ----------

  var ready = fetch("data/laddstationer.json", { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (data) {
      all = data.stations.map(function (a, i) {
        return rimlig({ i: i, pos: [a[0], a[1]], name: a[2], operator: a[3], sockets: a[4], maxKw: a[5], fast: !!a[6], extra: a[7] });
      });
      if (karta) karta.uppdatera();
      if (!origin) {
        setStatus(all.length.toLocaleString("sv-SE") + " laddstationer i Sverige. Sök på en ort eller tryck på Nära mig.");
      }
      return all;
    });
  ready.catch(function () {
    setStatus("Kunde inte ladda laddstationerna just nu. Ladda om sidan och försök igen.", true);
  });

  // ---------- Närmaste laddare ----------

  function showNearest(fit) {
    var list = visible();
    list.forEach(function (s) { s.dist = km(origin, s.pos); });
    list.sort(function (a, b) { return a.dist - b.dist; });
    var shown = list.slice(0, MAX_LIST);

    listEl.textContent = "";
    shown.forEach(function (s, idx) {
      var li = document.createElement("li");
      li.className = "ls-item";
      li.hidden = idx >= FIRST_LIST;
      var dot = document.createElement("span");
      dot.className = "ls-dot" + (s.fast ? " fast" : "");
      dot.setAttribute("aria-hidden", "true");
      li.appendChild(dot);
      // Gränsen för "inom 5 km" i texten ovanför syns också i listan.
      if (s.dist > 5 && idx && shown[idx - 1].dist <= 5) {
        var far = document.createElement("p");
        far.className = "ls-far";
        far.textContent = "Längre bort än 5 km";
        li.classList.add("ls-first-far");
        li.insertBefore(far, dot);
      }
      var body = document.createElement("div");
      body.className = "ls-item-body";
      var head = document.createElement("div");
      head.className = "ls-item-head";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ls-name";
      btn.textContent = s.name;
      var showOnMap = function () {
        ensureMap().then(function () {
          busy = true;
          karta.flytta(s);
          busy = false;
          karta.visaRuta(s);
          $("ls-map").scrollIntoView({ behavior: "smooth", block: "center" });
        }, function () { $("ls-map").scrollIntoView({ behavior: "smooth", block: "center" }); }); // där står varför kartan saknas
      };
      // Går kartan inte att visa öppnar namnet vägbeskrivningen i stället.
      btn.addEventListener("click", function () {
        if (document.body.classList.contains("ls-utan-karta")) window.open(directions(s), "_blank", "noopener");
        else showOnMap();
      });
      head.appendChild(btn);
      var dist = document.createElement("span");
      dist.className = "ls-dist";
      dist.textContent = distText(s);
      head.appendChild(dist);
      body.appendChild(head);
      // Operatören på en egen rad, sedan effekt, uttag och övrigt som brickor.
      if (s.operator) {
        var op = document.createElement("p");
        op.className = "ls-op";
        op.textContent = s.operator;
        body.appendChild(op);
      }
      var tags = document.createElement("p");
      tags.className = "ls-tags";
      var kwTxt = kwText(s);
      var tag = function (text, cls) {
        var t = document.createElement("span");
        t.className = "ls-tag" + (cls ? " " + cls : "");
        t.textContent = text;
        tags.appendChild(t);
      };
      // Laddeffekten först, så att man ser direkt om det är snabbladdning.
      if (kwTxt) tag(kwTxt, "ls-kw" + (s.fast && s.maxKw >= 50 ? " fast" : ""));
      if (s.fast) tag("Snabbladdare", "fast-txt");
      (s.sockets ? s.sockets.split(", ") : []).forEach(function (x) {
        if (/^upp till /.test(x) && kwTxt) return; // effekten står redan först
        // "4 × Typ 2 (11 kW)": effekten står redan i första brickan när den är densamma.
        tag(kwTxt ? x.replace(" (" + String(s.maxKw).replace(".", ",") + " kW)", "") : x);
      });
      (s.extra ? s.extra.split(" · ") : []).forEach(function (x) { tag(x, "soft"); });
      if (!tags.childNodes.length) tag("Uppgifter om uttag och effekt saknas", "soft");
      body.appendChild(tags);
      var actions = document.createElement("div");
      actions.className = "ls-actions";
      if (!mapReady || karta || !document.body.classList.contains("ls-utan-karta")) {
        var mapBtn = document.createElement("button");
        mapBtn.type = "button";
        mapBtn.className = "ls-dir ls-onmap";
        mapBtn.textContent = "Visa på kartan";
        mapBtn.addEventListener("click", showOnMap);
        actions.appendChild(mapBtn);
      }
      var a = document.createElement("a");
      a.href = directions(s);
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "ls-dir";
      a.textContent = "Vägbeskrivning ↗";
      actions.appendChild(a);
      body.appendChild(actions);
      li.appendChild(body);
      listEl.appendChild(li);
    });
    $("ls-results").hidden = !shown.length;
    var more = $("ls-more");
    more.hidden = shown.length <= FIRST_LIST;
    more.onclick = function () {
      Array.prototype.forEach.call(listEl.children, function (li) { li.hidden = false; });
      more.hidden = true;
      setStatus(msg(shown.length));
      if (listEl.children[FIRST_LIST]) listEl.children[FIRST_LIST].querySelector(".ls-name").focus();
    };

    if (!shown.length) {
      setStatus("Inga laddstationer hittades.", true);
      return;
    }
    var near = list.filter(function (s) { return s.dist <= 5; }).length;
    // n: hur många som syns i listan just nu (fler efter "Visa fler").
    function msg(n) {
      var within = (near < 2 ? "" : " " + near + " finns inom 5 km.") + (list.length > n ? " Listan visar de " + n + " närmaste." : "");
      if (originKind === "me") return "Närmaste laddstation ligger " + fmtKm(shown[0].dist) + " från dig (fågelvägen)." + within;
      return (originKind === "place" ? "Laddstationer nära " + originName + "." : "Laddstationer runt kartans mitt.") + within +
        (me ? " Avstånden räknas fågelvägen från din position."
            : " Tryck på Nära mig för att se avstånden från dig.");
    }
    setStatus(msg(Math.min(FIRST_LIST, shown.length)));
    if (fit) {
      var from = origin;
      ensureMap().then(function () {
        if (origin !== from) return;
        busy = true;
        karta.passa([from].concat(shown.slice(0, 8).map(function (s) { return s.pos; })), function () { busy = false; });
      }, function () {});
    }
    moved = false;
    hereBtn.hidden = true;
  }

  function nearestFrom(pos, kind, name) {
    origin = pos;
    originKind = kind;
    originName = name || "";
    ready.then(function () { showNearest(true); }, function () {
      setStatus("Kunde inte ladda laddstationerna just nu. Ladda om sidan och försök igen.", true);
    });
  }

  function setMe(pos) {
    me = pos;
    if (karta) karta.plats();
  }

  function placeMe() {
    if (!meMarker) {
      var el = document.createElement("div");
      el.className = "ls-me";
      el.setAttribute("aria-label", "Din position");
      el.setAttribute("role", "img");
      meMarker = new maplibregl.Marker({ element: el });
    }
    meMarker.setLngLat(lngLat(me)).addTo(map);
  }

  // Har besökaren redan tillåtit platsåtkomst för sajten hämtas positionen tyst,
  // så att avstånden visas från besökaren även när man söker på en annan ort.
  if (navigator.permissions && navigator.geolocation) {
    navigator.permissions.query({ name: "geolocation" }).then(function (st) {
      if (st.state !== "granted") return;
      navigator.geolocation.getCurrentPosition(function (p) {
        if (me) return;
        setMe([p.coords.latitude, p.coords.longitude]);
        if (origin) ready.then(function () { showNearest(false); });
      }, function () {}, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
    }).catch(function () {});
  }

  // ---------- Min position ----------

  $("ls-locate").addEventListener("click", function () {
    if (!navigator.geolocation) {
      setStatus("Din webbläsare kan inte visa din position. Sök på en ort i stället.", true);
      return;
    }
    setStatus("Hämtar din position …");
    navigator.geolocation.getCurrentPosition(function (p) {
      var pos = [p.coords.latitude, p.coords.longitude];
      setMe(pos);
      nearestFrom(pos, "me");
    }, function (err) {
      setStatus(err.code === 1
        ? "Du har inte gett sajten tillgång till din position. Sök på en ort i stället, eller tillåt platsåtkomst i webbläsaren."
        : "Kunde inte hitta din position just nu. Sök på en ort i stället.", true);
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  });

  // ---------- Sök ort eller adress ----------

  var searchNo = 0;

  $("ls-search").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("ls-place").value.trim();
    if (!q) { $("ls-place").focus(); return; }
    var mine = ++searchNo;
    setStatus("Söker efter " + q + " …");
    var url = NOMINATIM + "?format=jsonv2&limit=1&countrycodes=se&accept-language=sv&q=" + encodeURIComponent(q);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (res) {
      if (mine !== searchNo) return;
      if (!res.length) {
        setStatus("Hittade ingen plats som heter " + q + ". Prova en annan stavning eller en större ort.", true);
        return;
      }
      nearestFrom([parseFloat(res[0].lat), parseFloat(res[0].lon)], "place", res[0].name || q);
    }).catch(function () {
      if (mine !== searchNo) return;
      setStatus("Kunde inte söka efter platsen just nu. Försök igen om en stund.", true);
    });
  });

  // Töms sökfältet försvinner också den sökta orten och listan.
  $("ls-place").addEventListener("input", function () {
    if (this.value.trim()) return;
    searchNo++;
    if (originKind !== "place") return;
    origin = null; originKind = originName = "";
    listEl.textContent = "";
    $("ls-results").hidden = true;
    setStatus("Sök på en ort eller tryck på Nära mig.");
  });

  // ---------- Snabbladdare och "visa närmaste här" ----------

  fastEl.addEventListener("change", function () {
    ready.then(function () {
      if (karta) { karta.stang(); karta.uppdatera(); }
      if (origin) showNearest(false);
    });
  });

  hereBtn.addEventListener("click", function () {
    origin = karta.mitt();
    originKind = "map";
    originName = "";
    ready.then(function () { showNearest(false); });
  });
})();
