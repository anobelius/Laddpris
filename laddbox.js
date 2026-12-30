/* Elladda – laddtidsräknare på sidan om laddbox. Använder cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var POWERS = [
    [2.3, "Vanligt uttag", "2,3 kW"],
    [3.7, "Laddbox 1\u2011fas 16\u00a0A", "3,7 kW"],
    [7.4, "Laddbox 1\u2011fas 32\u00a0A", "7,4 kW"],
    [11, "Laddbox 3\u2011fas 16\u00a0A", "11 kW"],
    [22, "Laddbox 3\u2011fas 32\u00a0A", "22 kW"]
  ];
  var utanForlust = false; // valet "Räkna med laddförluster" på startsidan
  try { utanForlust = (JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {}).losses === false; } catch (e) { /* privat läge */ }
  var LOSS = utanForlust ? 1 : 0.9;
  var $ = function (id) { return document.getElementById(id); };
  var sel = $("lb-car");

  var groups = {};
  CARS.forEach(function (c) {
    if (!groups[c.brand]) {
      groups[c.brand] = document.createElement("optgroup");
      groups[c.brand].label = c.brand;
      sel.appendChild(groups[c.brand]);
    }
    var o = document.createElement("option");
    o.value = c.id;
    o.textContent = window.voltladdName(c) + " – " + c.kwh.toLocaleString("sv-SE") + " kWh";
    groups[c.brand].appendChild(o);
  });
  // Ingen förvald bil: besökaren väljer sin egen. Valet sparas och gäller på alla sidor.
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  try {
    var saved = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
    // Länken från en bils sida tar med bilen (#bil=…). Den sparade bilen ändras inte.
    var lank = /^#bil=([\w-]+)$/.exec(location.hash);
    if (lank) saved = { car: lank[1] };
    sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  } catch (e) { sel.value = ""; }
  sel.addEventListener("change", function () { window.voltladdSparaBil(sel); });
  // Sökruta i stället för rullista (bilsok.js).
  if (window.voltladdCarSearch) window.voltladdCarSearch("lb-car");
  // Visar "Välj din bil" eller resultatet. Returnerar true när en bil är vald.
  function hasCar(pickId) {
    var has = !!sel.value;
    $(pickId).hidden = has;
    Array.prototype.forEach.call(document.querySelectorAll("[data-needs-car]"), function (e) { e.hidden = !has; });
    return has;
  }

  function dur(h) {
    var m = Math.round(h * 60), hh = Math.floor(m / 60), mm = m % 60;
    return hh ? hh + " h" + (mm ? " " + mm + " min" : "") : mm + " min";
  }

  // Samma regel som carPower i app.js: 11 och 22 kW är 3-fas; en bil som bara
  // laddar på en fas får en fas av dem (3,7 resp. 7,4 kW).
  function carPower(box, car) {
    if (!car.ac) return box;
    if (car.fas === 1) return Math.min(box === 11 ? 3.7 : box === 22 ? 7.4 : box, car.ac);
    if (car.fas === 2 && box <= 7.4) return Math.min(box, car.enfas || car.ac / 2);
    return Math.min(box, car.ac);
  }

  function render() {
    if (!hasCar("lb-pick")) return;
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    var w = window.voltladdWinter();   // vinterläget från startsidan
    var loss = w && !utanForlust ? w.loss : LOSS;
    var energy = car.kwh * 0.6 / loss; // 20–80 %
    var daily = 4 * car.mil * window.voltladdUse(w, car) / loss; // 4 mil per dag
    var body = $("lb-rows");
    body.innerHTML = "";
    // Finns bilen med en annan inbyggd laddare får den versionen en egen rad, med laddboxen som passar den.
    var alt = car.acAlt, altBox = !alt ? 0 : alt > 11 ? 22 : alt > 7.4 ? 11 : 7.4;
    var rader = [];
    POWERS.forEach(function (p) {
      rader.push([p[1], p[2], p[0], carPower(p[0], car)]);
      if (p[0] === altBox) rader.push([p[1] + ", bil med " + alt.toLocaleString("sv-SE") + "\u00a0kW", p[2], p[0], alt]);
    });
    rader.forEach(function (p) {
      var tr = document.createElement("tr");
      var a = document.createElement("td");
      a.textContent = p[0];
      var small = document.createElement("small");
      small.textContent = p[1].replace(" ", "\u00a0");
      var kw = p[3];
      if (kw < p[2]) small.textContent += " – bilen tar " + kw.toLocaleString("sv-SE") + "\u00a0kW";
      a.appendChild(small);
      var b = document.createElement("td");
      b.textContent = dur(energy / kw);
      var c = document.createElement("td");
      c.textContent = dur(daily / kw);
      tr.append(a, b, c);
      body.appendChild(tr);
    });
    $("lb-note").textContent = "20–80 % motsvarar ungefär " + Math.round(energy) + " kWh från elnätet för " +
      window.voltladdName(car) + (utanForlust ? ". Laddförluster är inte medräknade, som du valt på startsidan. 4 mil" : ", inklusive laddförluster. 4 mil") + " per dag ≈ " +
      daily.toLocaleString("sv-SE", { maximumFractionDigits: 1 }) +
      " kWh. " + window.voltladdName(car) + " laddar med högst " + car.ac.toLocaleString("sv-SE") + " kW växelström" + (alt ? " i vanligt utförande" : "") +
      (car.fas === 1 ? " på en fas, så en 3-fasladdbox ger bara en fas av effekten."
        : car.enfas ? ", på två faser eller på en fas med 32 A."
        : car.fas === 2 ? " på två faser, så en 1-fasladdbox ger högst " + (car.ac / 2).toLocaleString("sv-SE") + " kW."
        : alt > car.ac ? "."
        : ", och en laddbox med högre effekt än så gör ingen skillnad.") +
      (car.acAlt ? " Bilen finns även med " + car.acAlt.toLocaleString("sv-SE") + " kW, som står på en egen rad ovan. Kontrollera vilken din har." : "") +
      (car.acKan ? " Uppgifterna skiljer sig: det finns också källor som anger " + car.acKan.toLocaleString("sv-SE") + " kW för den här bilen. Då tar 20–80 % ungefär " + dur(energy / car.acKan) + ". Kontrollera vad som gäller för din." : "") +
      (w ? " Räknat med " + w.text + ", som du valt på startsidan." : "");
  }
  sel.addEventListener("change", render);
  render();
})();
