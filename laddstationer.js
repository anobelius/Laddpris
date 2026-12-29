/* Elladda – karta över laddstationer nära dig.
 * Kartan: MapLibre GL (vendor/maplibre) med kartstilar från OpenFreeMap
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
  var map = null;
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
  }

  // Kartbiblioteket (ca 1 MB) och kartan laddas först när kartan syns på skärmen
  // eller när besökaren söker. Då går sidan snabbt att använda även på enklare
  // mobiler, och listan med närmaste laddare fungerar utan att vänta på kartan.
  function mapFailed() {
    var el = $("ls-map"), p = document.createElement("p"), b = document.createElement("button");
    map = null;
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

  function ensureMap() {
    if (mapReady) return mapReady;
    var el = $("ls-map");
    el.textContent = "Laddar kartan …";
    mapReady = new Promise(function (resolve, reject) {
      if (window.maplibregl) return resolve();
      var sc = document.createElement("script");
      sc.src = el.getAttribute("data-lib");
      sc.onload = resolve;
      sc.onerror = reject;
      document.body.appendChild(sc);
    }).then(function () {
      el.textContent = "";
      el.classList.remove("ls-map-off");
      document.body.classList.remove("ls-utan-karta");
      initMap(); // lagren läggs till i "style.load" när stilen är klar
      return map;
    }).catch(function (e) {
      mapFailed();
      throw e;
    });
    var p = mapReady;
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
      if (map) {
        if (map.isStyleLoaded()) addLayers();
        else map.once("load", addLayers);
      }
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
          map.jumpTo({ center: lngLat(s.pos), zoom: Math.max(map.getZoom(), 15) });
          busy = false;
          openPopup(s);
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
      if (!mapReady || map) {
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
        var b = new maplibregl.LngLatBounds(lngLat(from), lngLat(from));
        shown.slice(0, 8).forEach(function (s) { b.extend(lngLat(s.pos)); });
        busy = true;
        map.fitBounds(b, { padding: { top: 60, bottom: 60, left: 40, right: 40 }, maxZoom: 15, duration: 900 });
        map.once("moveend", function () { busy = false; });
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
    if (map) placeMe();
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
      if (popup) popup.remove();
      refreshMapData();
      if (origin) showNearest(false);
    });
  });

  hereBtn.addEventListener("click", function () {
    var c = map.getCenter();
    origin = [c.lat, c.lng];
    originKind = "map";
    originName = "";
    ready.then(function () { showNearest(false); });
  });
})();
