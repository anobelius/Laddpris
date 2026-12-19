/* Voltladd – karta över laddstationer nära dig.
 * Kartan: OpenStreetMap via Leaflet (vendor/leaflet).
 * Laddstationerna: data/laddstationer.json, som scripts/laddstationer.js hämtar
 * från OpenStreetMap varje vecka. Avstånden räknas i webbläsaren, så besökarens
 * position skickas aldrig någonstans. Ortsökning: OpenStreetMaps Nominatim.
 */
(function () {
  "use strict";

  var NOMINATIM = "https://nominatim.openstreetmap.org/search";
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

  if (!window.L) {
    setStatus("Kartan kunde inte laddas. Ladda om sidan och försök igen.", true);
    return;
  }

  // ---------- Kartan ----------

  var map = L.map("ls-map", { preferCanvas: true, scrollWheelZoom: false }).setView([62.5, 16.5], 5);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" rel="noopener" target="_blank">OpenStreetMap</a>-bidragsgivare'
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  // Scrollhjulet zoomar först när man klickat i kartan, så att sidan går att scrolla förbi.
  map.on("click", function () { map.scrollWheelZoom.enable(); });
  map.getContainer().addEventListener("mouseleave", function () { map.scrollWheelZoom.disable(); });

  var layer = L.layerGroup().addTo(map);
  var meMarker = null;
  var all = [];
  var markers = [];
  var origin = null;      // punkten listan sorteras efter (du, en sökt ort eller kartans mitt)
  var originKind = "";    // "me", "place" eller "map"
  var originName = "";    // ortens namn när originKind är "place"
  var me = null;          // din position, om du delat den: avstånden räknas härifrån
  var moved = false;
  var busy = false;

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

  function directions(s) {
    return "https://www.google.com/maps/dir/?api=1&destination=" + s.pos[0] + "," + s.pos[1];
  }

  function infoText(s) {
    var info = [];
    if (s.fast) info.push("Snabbladdare");
    if (s.operator) info.push(s.operator);
    if (s.sockets) info.push(s.sockets);
    if (s.extra) info.push(s.extra);
    return info.join(" · ");
  }

  // Avstånd som visas: från din position om den är känd, annars från punkten du sökte på.
  function distText(s) {
    if (me) return fmtKm(km(me, s.pos)) + " från dig";
    if (!origin) return "";
    return fmtKm(km(origin, s.pos)) + (originKind === "place" ? " från " + originName : " från kartans mitt");
  }

  function popupHtml(s) {
    var d = distText(s);
    return '<div class="ls-pop"><strong>' + esc(s.name) + "</strong>" +
      (d ? "<br>" + esc(d) : "") +
      (infoText(s) ? "<br>" + esc(infoText(s)) : "") +
      '<br><a href="' + directions(s) + '" target="_blank" rel="noopener">Vägbeskrivning ↗</a></div>';
  }

  // ---------- Data ----------

  var ready = fetch("data/laddstationer.json", { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (data) {
      all = data.stations.map(function (a) {
        return { pos: [a[0], a[1]], name: a[2], operator: a[3], sockets: a[4], maxKw: a[5], fast: !!a[6], extra: a[7] };
      });
      drawMarkers();
      if (!origin) {
        setStatus(all.length.toLocaleString("sv-SE") + " laddstationer i Sverige. Tryck på ”Visa laddare nära mig” eller sök på en ort.");
      }
      return all;
    });
  ready.catch(function () {
    setStatus("Kunde inte ladda laddstationerna just nu. Ladda om sidan och försök igen.", true);
  });

  function visible() {
    return all.filter(function (s) { return !fastEl.checked || s.fast; });
  }

  function drawMarkers() {
    layer.clearLayers();
    markers = [];
    visible().forEach(function (s) {
      var m = L.circleMarker(s.pos, {
        radius: s.fast ? 7 : 5.5,
        color: "#fff",
        weight: 1.5,
        fillColor: s.fast ? "#d9480f" : "#0f766e",
        fillOpacity: 1
      });
      m.bindPopup(function () { return popupHtml(s); });
      m.addTo(layer);
      s.marker = m;
      markers.push(m);
    });
  }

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
      var head = document.createElement("div");
      head.className = "ls-item-head";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ls-name";
      btn.textContent = s.name;
      btn.addEventListener("click", function () {
        busy = true;
        map.setView(s.pos, Math.max(map.getZoom(), 15), { animate: false });
        busy = false;
        s.marker.openPopup();
        $("ls-map").scrollIntoView({ behavior: "smooth", block: "center" });
      });
      head.appendChild(btn);
      var dist = document.createElement("span");
      dist.className = "ls-dist";
      dist.textContent = distText(s);
      head.appendChild(dist);
      li.appendChild(head);
      var p = document.createElement("p");
      p.className = "ls-info";
      p.textContent = infoText(s) || "Inga detaljer om uttag registrerade.";
      li.appendChild(p);
      var a = document.createElement("a");
      a.href = directions(s);
      a.target = "_blank";
      a.rel = "noopener";
      a.className = "ls-dir";
      a.textContent = "Vägbeskrivning ↗";
      li.appendChild(a);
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
    if (fit) {
      busy = true;
      var pts = shown.slice(0, 8).map(function (s) { return s.pos; }).concat([origin]);
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15, animate: false });
      busy = false;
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
    if (meMarker) meMarker.remove();
    meMarker = L.circleMarker(pos, { radius: 8, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1, pane: "markerPane" })
      .bindPopup("Du är här").addTo(map);
  }

  // Har besökaren redan tillåtit platsåtkomst för sajten hämtas positionen tyst,
  // så att avstånden visas från dig även när du söker på en annan ort.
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
      drawMarkers();
      if (origin) showNearest(false);
    });
  });

  // Knappen visas när besökaren själv flyttat eller zoomat kartan.
  function userMoved() { if (!busy) moved = true; }
  var box = map.getContainer();
  map.on("dragstart", userMoved);
  box.addEventListener("wheel", userMoved, { passive: true });
  box.addEventListener("dblclick", userMoved);
  box.addEventListener("touchstart", function (e) { if (e.touches.length > 1) userMoved(); }, { passive: true });
  box.addEventListener("click", function (e) { if (e.target.closest(".leaflet-control-zoom")) userMoved(); });
  box.addEventListener("keydown", function (e) { if (/^(Arrow|\+|-|=)/.test(e.key)) userMoved(); });
  map.on("moveend", function () {
    if (!busy && moved) hereBtn.hidden = map.getZoom() < 9;
  });
  hereBtn.addEventListener("click", function () {
    var c = map.getCenter();
    origin = [c.lat, c.lng];
    originKind = "map";
    originName = "";
    ready.then(function () { showNearest(false); });
  });
})();
