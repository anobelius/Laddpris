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
  var LOSS = 0.9;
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
    o.textContent = c.brand + " " + c.model + " – " + c.kwh.toLocaleString("sv-SE") + " kWh";
    groups[c.brand].appendChild(o);
  });
  // Ingen förvald bil: besökaren väljer sin egen. Valet sparas och gäller på alla sidor.
  var ph = document.createElement("option");
  ph.value = ""; ph.textContent = "Välj din bil"; ph.disabled = true;
  sel.insertBefore(ph, sel.firstChild);
  try {
    var saved = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
    sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "";
  } catch (e) { sel.value = ""; }
  sel.addEventListener("change", function () {
    try {
      var s = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
      s.car = sel.value;
      localStorage.setItem("voltladd-settings-v1", JSON.stringify(s));
    } catch (e) { /* privat läge */ }
  });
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
    var loss = w ? w.loss : LOSS;
    var energy = car.kwh * 0.6 / loss; // 20–80 %
    var daily = 4 * car.mil * window.voltladdUse(w, car) / loss; // 4 mil per dag
    var body = $("lb-rows");
    body.innerHTML = "";
    POWERS.forEach(function (p) {
      var tr = document.createElement("tr");
      var a = document.createElement("td");
      a.textContent = p[1];
      var small = document.createElement("small");
      small.textContent = p[2].replace(" ", "\u00a0");
      var kw = carPower(p[0], car);
      if (kw < p[0]) small.textContent += " – bilen tar " + kw.toLocaleString("sv-SE") + "\u00a0kW";
      a.appendChild(small);
      var b = document.createElement("td");
      b.textContent = dur(energy / kw);
      var c = document.createElement("td");
      c.textContent = dur(daily / kw);
      tr.append(a, b, c);
      body.appendChild(tr);
    });
    $("lb-note").textContent = "20–80 % motsvarar ungefär " + Math.round(energy) + " kWh från elnätet för " +
      car.brand + " " + car.model + ", inklusive laddförluster. 4 mil per dag ≈ " +
      daily.toLocaleString("sv-SE", { maximumFractionDigits: 1 }) +
      " kWh. " + car.brand + " " + car.model + " laddar med högst " + car.ac.toLocaleString("sv-SE") + " kW växelström" +
      (car.fas === 1 ? " på en fas, så en 3-fasladdbox ger bara en fas av effekten."
        : car.enfas ? ", på två faser eller på en fas med 32 A."
        : car.fas === 2 ? " på två faser, så en 1-fasladdbox ger högst " + (car.ac / 2).toLocaleString("sv-SE") + " kW."
        : ", och en laddbox med högre effekt än så gör ingen skillnad.") +
      (car.acAlt ? " Bilen finns även med " + car.acAlt.toLocaleString("sv-SE") + " kW" +
        (car.acAlt > 7.4 ? "; då tar 20–80 % ca " + dur(energy / car.acAlt) + " på en 3-fasladdbox som ger minst den effekten" : "") + ". Kontrollera vilken din har." : "") +
      (w ? " Räknat med " + w.name + " vinter, som du valt på startsidan." : "");
  }
  sel.addEventListener("change", render);
  render();
})();
