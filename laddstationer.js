/* Voltladd – karta över laddstationer nära dig.
 * Kartan: MapLibre GL (vendor/maplibre) med kartstilar från OpenFreeMap
 * (© OpenMapTiles, data © OpenStreetMap-bidragsgivare).
 * Laddstationerna: data/laddstationer.json, som scripts/laddstationer.js hämtar
 * från OpenStreetMap varje vecka. Avstånden räknas i besökarens webbläsare,
 * så positionen skickas aldrig någonstans. Ortsökning: OpenStreetMaps Nominatim.
 */
(function () {
  "use strict";

  var NOMINATIM = "https://nominatim.openstreetmap.org/search";
  var STYLE = {
    light: "https://tiles.openfreemap.org/styles/liberty",
    dark: "https://tiles.openfreemap.org/styles/dark"
  };
  var COLOR = { fast: "#e8590c", slow: "#0f766e" };
  var MAX_LIST = 25;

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

  function popupHtml(s) {
    var d = distText(s);
    return '<div class="ls-pop">' +
      '<span class="ls-pop-kind ' + (s.fast ? "fast" : "slow") + '">' + (s.fast ? "Snabbladdare" : "Laddare") + "</span>" +
      "<strong>" + esc(s.name) + "</strong>" +
      (d ? '<span class="ls-pop-dist">' + esc(d) + "</span>" : "") +
      (infoText(s) ? "<p>" + esc(infoText(s)) + "</p>" : "") +
      '<a class="ls-pop-dir" href="' + directions(s) + '" target="_blank" rel="noopener">Vägbeskrivning ↗</a></div>';
  }

  function visible() {
    return all.filter(function (s) { return !fastEl.checked || s.fast; });
  }

  // ---------- Kartan ----------

  function theme() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark" ? "dark" : "light";
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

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
    var dark = theme() === "dark";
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
        "circle-color": dark ? "#2dd4bf" : COLOR.slow,
        "circle-radius": ["step", ["get", "point_count"], 15, 10, 18, 50, 22, 200, 27],
        "circle-stroke-width": 3,
        "circle-stroke-color": dark ? "#0e1513" : "#fff",
        "circle-opacity": 0.95
      }
    });
    map.addLayer({
      id: "ls-cluster-count",
      type: "symbol",
      source: "ls",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": ["Noto Sans Bold"],
        "text-size": 13,
        "text-allow-overlap": true
      },
      paint: { "text-color": dark ? "#06211d" : "#fff" }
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
  // så att laddstationerna syns tydligt.
  var SV_NAME = ["coalesce", ["get", "name:sv"], ["get", "name:latin"], ["get", "name"]];
  // Mörka stilen får lite färg, som kartappar i mörkt läge: blått vatten, grönaktiga parker.
  var DARK_PAINT = {
    background: ["background-color", "#1c1f22"],
    water: ["fill-color", "#15283d"],
    waterway: ["line-color", "#15283d"],
    landcover_wood: ["fill-color", "#1d2a24"],
    landuse_park: ["fill-color", "#1d2a24"],
    water_name: ["text-color", "#6f93b8"]
  };
  function tidyStyle() {
    if (theme() === "dark") {
      Object.keys(DARK_PAINT).forEach(function (id) {
        if (map.getLayer(id)) map.setPaintProperty(id, DARK_PAINT[id][0], DARK_PAINT[id][1]);
      });
      if (map.getLayer("water_name")) map.setPaintProperty("water_name", "text-halo-color", "#15283d");
    }
    map.getStyle().layers.forEach(function (l) {
      if (/^poi_(r\d+|transit)$/.test(l.id)) {
        map.setLayoutProperty(l.id, "visibility", "none");
        return;
      }
      var tf = l.layout && l.layout["text-field"];
      if (tf && JSON.stringify(tf).indexOf("name") !== -1 && JSON.stringify(tf).indexOf("\"ref\"") === -1) {
        map.setLayoutProperty(l.id, "text-field", SV_NAME);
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
    popup = new maplibregl.Popup({ offset: 16, maxWidth: "290px", focusAfterOpen: false })
      .setLngLat(lngLat(s.pos))
      .setHTML(popupHtml(s))
      .addTo(map);
  }

  var moved = false;
  var busy = false;

  function initMap() {
    if (!window.maplibregl) throw new Error("ingen MapLibre");
    map = new maplibregl.Map({
      container: "ls-map",
      style: STYLE[theme()],
      center: [16.5, 62.3],
      zoom: 3.9,
      minZoom: 3,
      maxZoom: 18,
      maxBounds: [[-5, 50], [40, 72]],
      attributionControl: { compact: true },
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
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.scrollZoom.disable();
    // Scrollhjulet zoomar först när man klickat i kartan, så att sidan går att scrolla förbi.
    map.on("click", function () { map.scrollZoom.enable(); });
    map.getContainer().addEventListener("mouseleave", function () { map.scrollZoom.disable(); });

    map.on("style.load", function () {
      tidyStyle();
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

    // Byt kartstil när sajten byter mellan ljust och mörkt läge.
    var current = theme();
    new MutationObserver(function () {
      var t = theme();
      if (t === current) return;
      current = t;
      map.setStyle(STYLE[t]);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  try {
    initMap();
  } catch (e) {
    map = null;
    $("ls-map").classList.add("ls-map-off");
    $("ls-map").textContent = "Kartan kan inte visas i den här webbläsaren, men listan med närmaste laddstationer fungerar.";
  }

  // ---------- Data ----------

  var ready = fetch("data/laddstationer.json", { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (data) {
      all = data.stations.map(function (a, i) {
        return { i: i, pos: [a[0], a[1]], name: a[2], operator: a[3], sockets: a[4], maxKw: a[5], fast: !!a[6], extra: a[7] };
      });
      if (map) {
        if (map.isStyleLoaded()) addLayers();
        else map.once("load", addLayers);
      }
      if (!origin) {
        setStatus(all.length.toLocaleString("sv-SE") + " laddstationer i Sverige. Tryck på ”Visa laddare nära mig” eller sök på en ort.");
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
    shown.forEach(function (s) {
      var li = document.createElement("li");
      li.className = "ls-item";
      var dot = document.createElement("span");
      dot.className = "ls-dot" + (s.fast ? " fast" : "");
      dot.setAttribute("aria-hidden", "true");
      li.appendChild(dot);
      var body = document.createElement("div");
      body.className = "ls-item-body";
      var head = document.createElement("div");
      head.className = "ls-item-head";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ls-name";
      btn.textContent = s.name;
      btn.addEventListener("click", function () {
        if (!map) return;
        busy = true;
        map.jumpTo({ center: lngLat(s.pos), zoom: Math.max(map.getZoom(), 15) });
        busy = false;
        openPopup(s);
        $("ls-map").scrollIntoView({ behavior: "smooth", block: "center" });
      });
      head.appendChild(btn);
      var dist = document.createElement("span");
      dist.className = "ls-dist";
      dist.textContent = distText(s);
      head.appendChild(dist);
      body.appendChild(head);
      var p = document.createElement("p");
      p.className = "ls-info";
      p.textContent = (s.fast ? "Snabbladdare · " : "") + (infoText(s) || "Inga detaljer om uttag registrerade.");
      body.appendChild(p);
      var a = document.createElement("a");
      a.href = directions(s);
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "ls-dir";
      a.textContent = "Vägbeskrivning ↗";
      body.appendChild(a);
      li.appendChild(body);
      listEl.appendChild(li);
    });
    $("ls-results").hidden = !shown.length;

    if (!shown.length) {
      setStatus("Inga laddstationer hittades.", true);
      return;
    }
    var near = list.filter(function (s) { return s.dist <= 5; }).length;
    var within = near > 1 ? " " + near + " finns inom 5 km." : "";
    var msg;
    if (originKind === "me") {
      msg = "Närmaste laddstation ligger " + fmtKm(shown[0].dist) + " från dig (fågelvägen)." + within;
    } else {
      msg = (originKind === "place" ? "Laddstationer nära " + originName + "." : "Laddstationer runt kartans mitt.") + within +
        (me ? " Avstånden räknas fågelvägen från din position."
            : " Tryck på ”Visa laddare nära mig” för att se avstånden från dig.");
    }
    setStatus(msg);
    if (fit && map) {
      var b = new maplibregl.LngLatBounds(lngLat(origin), lngLat(origin));
      shown.slice(0, 8).forEach(function (s) { b.extend(lngLat(s.pos)); });
      busy = true;
      map.fitBounds(b, { padding: 50, maxZoom: 15, duration: 900 });
      map.once("moveend", function () { busy = false; });
    }
    moved = false;
    hereBtn.hidden = true;
  }

  function nearestFrom(pos, kind, name) {
    origin = pos;
    originKind = kind;
    originName = name || "";
    ready.then(function () { showNearest(true); });
  }

  function setMe(pos) {
    me = pos;
    if (!map) return;
    if (!meMarker) {
      var el = document.createElement("div");
      el.className = "ls-me";
      el.setAttribute("aria-label", "Din position");
      el.setAttribute("role", "img");
      meMarker = new maplibregl.Marker({ element: el });
    }
    meMarker.setLngLat(lngLat(pos)).addTo(map);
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

  $("ls-search").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("ls-place").value.trim();
    if (!q) { $("ls-place").focus(); return; }
    setStatus("Söker efter " + q + " …");
    var url = NOMINATIM + "?format=jsonv2&limit=1&countrycodes=se&accept-language=sv&q=" + encodeURIComponent(q);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (res) {
      if (!res.length) {
        setStatus("Hittade ingen plats som heter " + q + ". Prova en annan stavning eller en större ort.", true);
        return;
      }
      nearestFrom([parseFloat(res[0].lat), parseFloat(res[0].lon)], "place", res[0].name || q);
    }).catch(function () {
      setStatus("Kunde inte söka efter platsen just nu. Försök igen om en stund.", true);
    });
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
