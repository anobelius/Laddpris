/* Voltladd – laddtidsräknare på sidan om laddbox. Använder cars.js. */
(function () {
  "use strict";
  var CARS = window.VOLTLADD_CARS;
  var POWERS = [
    [2.3, "Vanligt uttag", "2,3 kW"],
    [3.7, "Laddbox 1-fas 16 A", "3,7 kW"],
    [7.4, "Laddbox 1-fas 32 A", "7,4 kW"],
    [11, "Laddbox 3-fas 16 A", "11 kW"],
    [22, "Laddbox 3-fas 32 A", "22 kW"]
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
    o.textContent = c.brand + " " + c.model + " – " + c.kwh + " kWh";
    groups[c.brand].appendChild(o);
  });
  try {
    var saved = JSON.parse(localStorage.getItem("voltladd-settings-v1") || "{}") || {};
    sel.value = saved.car && CARS.some(function (c) { return c.id === saved.car; }) ? saved.car : "tesla-model-y-long-range";
  } catch (e) { sel.value = "tesla-model-y-long-range"; }

  function dur(h) {
    var m = Math.round(h * 60), hh = Math.floor(m / 60), mm = m % 60;
    return hh ? hh + " h" + (mm ? " " + mm + " min" : "") : mm + " min";
  }

  function render() {
    var car = CARS.filter(function (c) { return c.id === sel.value; })[0];
    var energy = car.kwh * 0.6 / LOSS; // 20–80 %
    var daily = 4 * car.mil / LOSS;    // 4 mil per dag
    var body = $("lb-rows");
    body.innerHTML = "";
    POWERS.forEach(function (p) {
      var tr = document.createElement("tr");
      var a = document.createElement("td");
      a.textContent = p[1];
      var small = document.createElement("small");
      small.textContent = " " + p[2];
      a.appendChild(small);
      var b = document.createElement("td");
      b.textContent = dur(energy / p[0]);
      var c = document.createElement("td");
      c.textContent = dur(daily / p[0]);
      tr.append(a, b, c);
      body.appendChild(tr);
    });
    $("lb-note").textContent = "20–80 % motsvarar ungefär " + Math.round(energy) + " kWh från elnätet för " +
      car.brand + " " + car.model + ", inklusive laddförluster. 4 mil per dag ≈ " +
      daily.toLocaleString("sv-SE", { maximumFractionDigits: 1 }) +
      " kWh. Bilens inbyggda laddare begränsar ofta effekten – många bilar klarar max 11 kW, och vissa mindre.";
  }
  sel.addEventListener("change", render);
  render();
})();
