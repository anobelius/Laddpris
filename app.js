/* Voltladd – räknar ut vad det kostar att ladda elbilen och när det är billigast.
 * Elpriser: https://www.elprisetjustnu.se (öppet API, priser i SEK/kWh exkl. moms).
 * Hanterar både timpriser (24 per dygn) och kvartspriser (96 per dygn). */
(function () {
  "use strict";

  var TZ = "Europe/Stockholm";
  var API = "https://www.elprisetjustnu.se/api/v1/prices/";
  var STORAGE_KEY = "voltladd-settings-v1";
  var LOSS_FACTOR = 0.9; // ca 10 % laddförluster
  var DEFAULT_KWH_PER_MIL = 1.8; // för "Annan bil"

  // Användbar batterikapacitet (kWh) och ungefärlig blandad förbrukning (kWh/mil),
  // avrundade värden. Förbrukningen är högre vintertid. Sorterad per märke;
  // id:t sparas i webbläsaren och ska inte ändras.
  var CARS = [
    { id: "audi-q4-e-tron-45", brand: "Audi", model: "Q4 e-tron 45", kwh: 77, mil: 1.9 },
    { id: "audi-q6-e-tron", brand: "Audi", model: "Q6 e-tron", kwh: 95, mil: 1.9 },
    { id: "audi-q8-e-tron-55", brand: "Audi", model: "Q8 e-tron 55", kwh: 106, mil: 2.3 },
    { id: "bmw-i4-edrive40", brand: "BMW", model: "i4 eDrive40", kwh: 81, mil: 1.7 },
    { id: "bmw-i5-edrive40", brand: "BMW", model: "i5 eDrive40", kwh: 81, mil: 1.8 },
    { id: "bmw-ix-xdrive50", brand: "BMW", model: "iX xDrive50", kwh: 105, mil: 2.2 },
    { id: "bmw-ix1-xdrive30", brand: "BMW", model: "iX1 xDrive30", kwh: 65, mil: 1.8 },
    { id: "bmw-ix3", brand: "BMW", model: "iX3", kwh: 74, mil: 1.9 },
    { id: "byd-atto-3", brand: "BYD", model: "Atto 3", kwh: 60, mil: 1.8 },
    { id: "byd-dolphin", brand: "BYD", model: "Dolphin", kwh: 60, mil: 1.6 },
    { id: "byd-seal", brand: "BYD", model: "Seal", kwh: 82, mil: 1.7 },
    { id: "byd-sealion-7", brand: "BYD", model: "Sealion 7", kwh: 82, mil: 1.9 },
    { id: "citroen-e-c4", brand: "Citroën", model: "ë-C4", kwh: 50, mil: 1.6 },
    { id: "cupra-born", brand: "Cupra", model: "Born", kwh: 58, mil: 1.6 },
    { id: "fiat-500e", brand: "Fiat", model: "500e", kwh: 37, mil: 1.4 },
    { id: "ford-explorer-extended-range", brand: "Ford", model: "Explorer Extended Range", kwh: 77, mil: 1.8 },
    { id: "ford-mustang-mach-e-extended-range", brand: "Ford", model: "Mustang Mach-E Extended Range", kwh: 91, mil: 2.0 },
    { id: "hyundai-inster", brand: "Hyundai", model: "Inster", kwh: 49, mil: 1.5 },
    { id: "hyundai-ioniq-5-long-range", brand: "Hyundai", model: "Ioniq 5 Long Range", kwh: 84, mil: 1.9 },
    { id: "hyundai-ioniq-6-long-range", brand: "Hyundai", model: "Ioniq 6 Long Range", kwh: 77, mil: 1.5 },
    { id: "hyundai-kona-electric", brand: "Hyundai", model: "Kona Electric", kwh: 65, mil: 1.5 },
    { id: "kia-ev3-long-range", brand: "Kia", model: "EV3 Long Range", kwh: 81, mil: 1.6 },
    { id: "kia-ev6-long-range", brand: "Kia", model: "EV6 Long Range", kwh: 77, mil: 1.8 },
    { id: "kia-ev9", brand: "Kia", model: "EV9", kwh: 96, mil: 2.3 },
    { id: "kia-niro-ev", brand: "Kia", model: "Niro EV", kwh: 64, mil: 1.6 },
    { id: "mercedes-benz-eqa-250", brand: "Mercedes-Benz", model: "EQA 250+", kwh: 70, mil: 1.7 },
    { id: "mercedes-benz-eqe-300", brand: "Mercedes-Benz", model: "EQE 300", kwh: 89, mil: 1.8 },
    { id: "mg-mg4-long-range", brand: "MG", model: "MG4 Long Range", kwh: 64, mil: 1.7 },
    { id: "nissan-ariya-87-kwh", brand: "Nissan", model: "Ariya 87 kWh", kwh: 87, mil: 1.9 },
    { id: "nissan-leaf", brand: "Nissan", model: "Leaf", kwh: 39, mil: 1.7 },
    { id: "peugeot-e-208", brand: "Peugeot", model: "e-208", kwh: 48, mil: 1.5 },
    { id: "peugeot-e-2008", brand: "Peugeot", model: "e-2008", kwh: 48, mil: 1.6 },
    { id: "polestar-2-long-range", brand: "Polestar", model: "2 Long Range", kwh: 79, mil: 1.8 },
    { id: "polestar-3-long-range", brand: "Polestar", model: "3 Long Range", kwh: 107, mil: 2.3 },
    { id: "polestar-4-long-range", brand: "Polestar", model: "4 Long Range", kwh: 94, mil: 2.0 },
    { id: "renault-5-e-tech", brand: "Renault", model: "5 E-Tech", kwh: 52, mil: 1.5 },
    { id: "renault-megane-e-tech", brand: "Renault", model: "Megane E-Tech", kwh: 60, mil: 1.6 },
    { id: "renault-zoe", brand: "Renault", model: "Zoe", kwh: 52, mil: 1.6 },
    { id: "skoda-elroq-85", brand: "Škoda", model: "Elroq 85", kwh: 77, mil: 1.7 },
    { id: "skoda-enyaq-85", brand: "Škoda", model: "Enyaq 85", kwh: 77, mil: 1.8 },
    { id: "tesla-model-3-long-range", brand: "Tesla", model: "Model 3 Long Range", kwh: 75, mil: 1.45 },
    { id: "tesla-model-3-rwd", brand: "Tesla", model: "Model 3 RWD", kwh: 57, mil: 1.4 },
    { id: "tesla-model-y-long-range", brand: "Tesla", model: "Model Y Long Range", kwh: 75, mil: 1.6 },
    { id: "tesla-model-y-rwd", brand: "Tesla", model: "Model Y RWD", kwh: 60, mil: 1.5 },
    { id: "toyota-bz4x", brand: "Toyota", model: "bZ4X", kwh: 64, mil: 1.8 },
    { id: "volkswagen-id-3-pro", brand: "Volkswagen", model: "ID.3 Pro", kwh: 58, mil: 1.6 },
    { id: "volkswagen-id-4-pro", brand: "Volkswagen", model: "ID.4 Pro", kwh: 77, mil: 1.8 },
    { id: "volkswagen-id-7-pro", brand: "Volkswagen", model: "ID.7 Pro", kwh: 77, mil: 1.6 },
    { id: "volkswagen-id-buzz", brand: "Volkswagen", model: "ID. Buzz", kwh: 79, mil: 2.2 },
    { id: "volvo-ec40", brand: "Volvo", model: "EC40", kwh: 79, mil: 1.9 },
    { id: "volvo-ex30-extended-range", brand: "Volvo", model: "EX30 Extended Range", kwh: 64, mil: 1.7 },
    { id: "volvo-ex30-single-motor", brand: "Volvo", model: "EX30 Single Motor", kwh: 49, mil: 1.7 },
    { id: "volvo-ex40-xc40-recharge", brand: "Volvo", model: "EX40 / XC40 Recharge", kwh: 79, mil: 2.0 },
    { id: "volvo-ex90", brand: "Volvo", model: "EX90", kwh: 107, mil: 2.4 }
  ];
  var DEFAULT_CAR = "tesla-model-y-long-range";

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
    if (date === today) return h >= 18 ? "i kväll" : "idag";
    if (date === addDays(today, 1)) return h < 7 ? "i natt" : "i morgon";
    return date;
  }

  function kr(v) {
    var abs = Math.abs(v);
    return v.toLocaleString("sv-SE", {
      style: "currency", currency: "SEK",
      minimumFractionDigits: abs < 100 ? 2 : 0,
      maximumFractionDigits: abs < 100 ? 2 : 0
    });
  }

  function krHel(v) {
    return Math.round(v).toLocaleString("sv-SE") + " kr";
  }

  function ore(sekPerKwh) {
    return Math.round(sekPerKwh * 100).toLocaleString("sv-SE") + " öre";
  }

  function duration(hours) {
    var mins = Math.round(hours * 60);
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
          return rows.map(function (r) {
            return {
              key: r.time_start,
              start: new Date(r.time_start),
              end: new Date(r.time_end),
              spot: Number(r.SEK_per_kWh)
            };
          });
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
      fetchDay(area, addDays(today, 1)).catch(function () { return null; })
    ]).then(function (days) {
      if (!days[0]) throw new Error("Inga priser för idag");
      var slots = days[0].concat(days[1] || []);
      slots.sort(function (a, b) { return a.start - b.start; });
      return { slots: slots, hasTomorrow: !!days[1], today: today };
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
      o.textContent = c.brand + " " + c.model + " – " + c.kwh + " kWh";
      groups[c.brand].appendChild(o);
    });
    sel.value = DEFAULT_CAR;
    var o = document.createElement("option");
    o.value = "custom";
    o.textContent = "Annan bil – ange batteristorlek";
    sel.appendChild(o);
  }

  function readSettings() {
    var carVal = $("car").value;
    var battery = carVal === "custom"
      ? Math.max(0, parseFloat(String($("battery").value).replace(",", ".")) || 0)
      : findCar(carVal).kwh;
    return {
      area: form.querySelector('input[name="area"]:checked').value,
      car: carVal,
      battery: battery,
      customBattery: $("battery").value,
      from: Number($("from").value),
      to: Number($("to").value),
      power: Number($("power").value),
      fees: Math.max(0, parseFloat(String($("fees").value).replace(",", ".")) || 0),
      vat: $("vat").checked,
      losses: $("losses").checked,
      milPerMonth: Math.max(0, parseFloat(String($("cmp-mil").value).replace(",", ".")) || 0),
      kwhPerMil: parseFloat(String($("cmp-kwh").value).replace(",", ".")) ||
        (carVal === "custom" ? DEFAULT_KWH_PER_MIL : findCar(carVal).mil),
      kwhPerMilRaw: $("cmp-kwh").value,
      fixed: parseFloat(String($("cmp-fixed").value).replace(",", ".")) || 0,
      fixedRaw: $("cmp-fixed").value,
      grid: Math.max(0, parseFloat(String($("pm-grid").value).replace(",", ".")) || 0),
      gridRaw: $("pm-grid").value,
      petrol: Math.max(0, parseFloat(String($("pm-petrol").value).replace(",", ".")) || 0),
      petrolRaw: $("pm-petrol").value,
      lpm: Math.max(0, parseFloat(String($("pm-lpm").value).replace(",", ".")) || 0),
      lpmRaw: $("pm-lpm").value
    };
  }

  function saveSettings(s) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch (e) { /* privat läge */ }
  }

  function restoreSettings() {
    var s;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"); } catch (e) { s = null; }
    if (!s) return;
    var radio = form.querySelector('input[name="area"][value="' + s.area + '"]');
    if (radio) radio.checked = true;
    if (s.car === "custom" || findCar(s.car)) $("car").value = s.car;
    if (s.customBattery) $("battery").value = s.customBattery;
    if (s.from != null) $("from").value = s.from;
    if (s.to != null) $("to").value = s.to;
    if ($("power").querySelector('option[value="' + s.power + '"]')) $("power").value = String(s.power);
    if (s.fees != null) $("fees").value = s.fees;
    if (typeof s.vat === "boolean") $("vat").checked = s.vat;
    if (typeof s.losses === "boolean") $("losses").checked = s.losses;
    if (s.milPerMonth != null) $("cmp-mil").value = s.milPerMonth;
    if (s.kwhPerMilRaw) $("cmp-kwh").value = s.kwhPerMilRaw;
    if (s.fixedRaw) $("cmp-fixed").value = s.fixedRaw;
    if (s.gridRaw) $("pm-grid").value = s.gridRaw;
    if (s.petrolRaw) $("pm-petrol").value = s.petrolRaw;
    if (s.lpmRaw) $("pm-lpm").value = s.lpmRaw;
  }

  // ---------- Beräkning ----------

  function effectivePrice(spot, s) {
    return spot * (s.vat ? 1.25 : 1) + s.fees / 100;
  }

  // Simulerar en laddning som startar vid startMs. Returnerar null om
  // prisdata saknas för att slutföra laddningen.
  function simulate(slots, startMs, energy, s) {
    var remaining = energy;
    var t = startMs;
    var cost = 0;
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      if (sl.end.getTime() <= t) continue;
      var from = Math.max(t, sl.start.getTime());
      if (from > t + 1000) return null; // lucka i datan
      var hours = (sl.end.getTime() - from) / 3.6e6;
      var e = Math.min(remaining, hours * s.power);
      cost += e * effectivePrice(sl.spot, s);
      remaining -= e;
      if (remaining <= 1e-9) {
        return { cost: cost, start: new Date(startMs), end: new Date(from + (e / s.power) * 3.6e6) };
      }
      t = sl.end.getTime();
    }
    return null;
  }

  function hourly(slots, s) {
    var map = {}, order = [];
    slots.forEach(function (sl) {
      var k = sl.key.slice(0, 13); // "2026-12-16T13" i lokal tid enligt API:t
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

  function setStatus(msg, isError) {
    var el = $("status");
    el.textContent = msg || "";
    el.classList.toggle("error", !!isError);
  }

  function render() {
    var s = readSettings();
    $("from-out").textContent = s.from + " %";
    $("to-out").textContent = s.to + " %";
    $("custom-battery-field").hidden = s.car !== "custom";
    saveSettings(s);

    if (!currentSlots) return;
    var data = currentSlots;
    var now = Date.now();
    var slots = data.slots;

    if (s.to <= s.from) {
      $("results").hidden = true;
      setStatus("Välj en högre till-nivå än från-nivå för att räkna ut laddningen.");
      return;
    }
    if (!s.battery) {
      $("results").hidden = true;
      setStatus("Ange batteriets storlek i kWh.");
      return;
    }
    setStatus("");
    $("results").hidden = false;

    var batteryEnergy = s.battery * (s.to - s.from) / 100;
    var energy = s.losses ? batteryEnergy / LOSS_FACTOR : batteryEnergy;
    var chargeHours = energy / s.power;

    var current = slots.filter(function (sl) {
      return sl.start.getTime() <= now && sl.end.getTime() > now;
    })[0];

    // Kandidater: starta nu, eller vid början av varje kommande prisperiod.
    var nowRun = simulate(slots, now, energy, s);
    var best = nowRun;
    slots.forEach(function (sl) {
      var st = sl.start.getTime();
      if (st <= now) return;
      var r = simulate(slots, st, energy, s);
      if (r && (!best || r.cost < best.cost - 1e-9)) best = r;
    });

    var info = num(energy) + " kWh från elnätet · ca " + duration(chargeHours) + " med " + num(s.power) + " kW";

    if (nowRun) {
      $("cost-now").textContent = kr(nowRun.cost);
      $("cost-now-sub").textContent = "Klar kl. " + hm(nowRun.end) +
        (current ? " · nu " + ore(effectivePrice(current.spot, s)) + "/kWh" : "");
    } else if (current) {
      $("cost-now").textContent = "ca " + kr(energy * effectivePrice(current.spot, s));
      $("cost-now-sub").textContent = "Uppskattat med nuvarande pris " +
        ore(effectivePrice(current.spot, s)) + "/kWh";
    } else {
      $("cost-now").textContent = "–";
      $("cost-now-sub").textContent = "Inget pris för just nu";
    }

    var summary = $("summary");
    if (best) {
      var startTxt = best.start.getTime() <= now + 1000 ? "nu" : hm(best.start);
      $("cost-best").textContent = kr(best.cost);
      $("cost-best-sub").textContent = "Starta " + (startTxt === "nu" ? "nu" : dayWord(best.start, data.today) + " kl. " + startTxt) +
        " · klar " + hm(best.end);

      if (nowRun && nowRun.cost - best.cost > 0.005 && best.start.getTime() > now + 1000) {
        var save = nowRun.cost - best.cost;
        var pct = nowRun.cost > 0 ? Math.round(save / nowRun.cost * 100) : null;
        summary.innerHTML = "";
        summary.append("Vänta och ladda ");
        var b = document.createElement("strong");
        b.textContent = dayWord(best.start, data.today) + " kl. " + hm(best.start) + "–" + hm(best.end);
        summary.append(b, " så sparar du ");
        var b2 = document.createElement("strong");
        b2.textContent = kr(save) + (pct !== null && pct > 0 && pct <= 100 ? " (" + pct + " %)" : "");
        summary.append(b2, ". " + info + ".");
      } else {
        summary.textContent = "Just nu är det billigaste tillfället – ladda direkt! " + info + ".";
      }
    } else {
      $("cost-best").textContent = "–";
      $("cost-best-sub").textContent = "Morgondagens priser saknas ännu";
      summary.textContent = "Laddningen sträcker sig längre än de priser som är publicerade. " +
        "Morgondagens priser kommer vanligtvis runt kl. 13. " + info + ".";
    }

    renderStats(slots, s, data);
    renderChart(slots, s, now, best, data);
    renderCheapest(slots, s, now, data);
    renderCompare(slots, s, best, energy, data);
  }

  function renderChart(slots, s, now, best, data) {
    var hours = hourly(slots, s).filter(function (h) { return h.end.getTime() > now; });
    var chart = $("chart");
    chart.innerHTML = "";
    if (!hours.length) return;

    var prices = hours.map(function (h) { return h.price; });
    var max = Math.max.apply(null, prices);
    var min = Math.min.apply(null, prices);
    var lowCut = min + (max - min) / 3;
    var highCut = min + (max - min) * 2 / 3;
    var floor = Math.min(0, min);
    var span = (max - floor) || 1;
    var minIdx = prices.indexOf(min), maxIdx = prices.indexOf(max);
    var lastDate = null;

    hours.forEach(function (h, i) {
      var bar = document.createElement("div");
      var cls = h.price <= lowCut ? "low" : h.price >= highCut ? "high" : "mid";
      if (max - min < 0.005) cls = "low";
      bar.className = "bar " + cls;
      if (h.start.getTime() <= now) bar.classList.add("now");
      if (best && h.start < best.end && h.end > best.start) bar.classList.add("sel");
      if (i === minIdx || i === maxIdx) bar.classList.add("minmax");

      var date = h.key.slice(0, 10);
      if (date !== lastDate) {
        bar.classList.add("day-start");
        bar.setAttribute("data-day", date === data.today ? "Idag" : "I morgon");
        lastDate = date;
      }

      var hour = h.key.slice(11, 13);
      bar.tabIndex = 0;
      bar.title = hour + ":00–" + hm(h.end) + " · " + ore(h.price) + "/kWh";

      var v = document.createElement("span");
      v.className = "v";
      v.textContent = Math.round(h.price * 100);
      var col = document.createElement("div");
      col.className = "col";
      col.style.height = Math.max(2, ((h.price - floor) / span) * 100) + "%";
      var lbl = document.createElement("span");
      lbl.className = "h";
      lbl.textContent = i === 0 ? "Nu" : hour;
      bar.append(v, col, lbl);
      chart.appendChild(bar);
    });

    var quarter = slots.length > 1 && (slots[1].start - slots[0].start) <= 15 * 60 * 1000;
    var notes = [];
    notes.push("Pris i öre/kWh" + (s.vat ? " inkl. moms" : " exkl. moms") +
      (s.fees ? " och påslag" : "") + ". Tryck på en stapel för att se priset.");
    if (quarter) notes.push("Priserna sätts per kvart – staplarna visar timmens medelpris, men beräkningen använder kvartspriserna.");
    if (!data.hasTomorrow) notes.push("Morgondagens priser publiceras vanligtvis runt kl. 13.");
    $("chart-note").textContent = notes.join(" ");
    $("chart").setAttribute("aria-label", "Stapeldiagram med elpris per timme, från " +
      ore(min) + " till " + ore(max) + " per kWh");
  }

  function renderStats(slots, s, data) {
    var today = slots.filter(function (sl) { return sl.key.slice(0, 10) === data.today; });
    if (!today.length) return;
    var min = today[0], max = today[0], sum = 0, weight = 0;
    today.forEach(function (sl) {
      var p = effectivePrice(sl.spot, s);
      if (p < effectivePrice(min.spot, s)) min = sl;
      if (p > effectivePrice(max.spot, s)) max = sl;
      var w = (sl.end - sl.start) / 3.6e6;
      sum += p * w;
      weight += w;
    });
    $("stats-title").textContent = "Dagens elpris i " + s.area + (s.vat ? " (inkl. moms)" : " (exkl. moms)");
    $("today-min").textContent = ore(effectivePrice(min.spot, s));
    $("today-min-t").textContent = "kl. " + hm(min.start) + "–" + hm(min.end);
    $("today-avg").textContent = ore(sum / weight);
    $("today-max").textContent = ore(effectivePrice(max.spot, s));
    $("today-max-t").textContent = "kl. " + hm(max.start) + "–" + hm(max.end);
  }

  function renderCheapest(slots, s, now, data) {
    var hours = hourly(slots, s).filter(function (h) { return h.end.getTime() > now; });
    var list = $("cheap-list");
    list.innerHTML = "";
    hours.slice().sort(function (a, b) { return a.price - b.price; }).slice(0, 6)
      .forEach(function (h) {
        var li = document.createElement("li");
        var t = document.createElement("span");
        t.className = "t";
        t.textContent = h.key.slice(11, 13) + "–" + hm(h.end);
        var small = document.createElement("small");
        small.textContent = h.start.getTime() <= now ? "pågår nu" : dayWord(h.start, data.today);
        t.appendChild(small);
        var p = document.createElement("span");
        p.className = "p";
        p.textContent = ore(h.price);
        li.append(t, p);
        list.appendChild(li);
      });
  }

  // Jämför månadskostnaden för laddning med olika elavtal. Alla priser
  // inkl. moms men exkl. nätavgift och energiskatt, som är samma oavsett avtal.
  function renderCompare(slots, s, best, energy, data) {
    $("cmp-kwh").placeholder = num(s.car === "custom" ? DEFAULT_KWH_PER_MIL : findCar(s.car).mil, 2);
    var withVat = { power: s.power, vat: true, fees: 0 };

    var today = slots.filter(function (sl) { return sl.key.slice(0, 10) === data.today; });
    var sum = 0, w = 0;
    today.forEach(function (sl) {
      var h = (sl.end - sl.start) / 3.6e6;
      sum += effectivePrice(sl.spot, withVat) * h;
      w += h;
    });
    var avg = w ? sum / w : null;

    var smart = null;
    if (best) {
      var r = simulate(slots, best.start.getTime(), energy, withVat);
      if (r) smart = r.cost / energy;
    }

    renderPerMil(slots, s, smart);

    var monthKwh = s.milPerMonth * s.kwhPerMil / (s.losses ? LOSS_FACTOR : 1);
    var rows = [
      { name: "Timpris + smart laddning", desc: "laddar under de billigaste timmarna", price: smart },
      { name: "Rörligt månadspris", desc: "ungefär dygnets snittpris", price: avg },
      { name: "Fast pris", desc: s.fixed ? "ditt pris" : "fyll i ditt pris ovan", price: s.fixed ? s.fixed / 100 : null }
    ];
    rows.forEach(function (r) { r.month = r.price == null ? null : r.price * monthKwh; });
    var valid = rows.filter(function (r) { return r.month != null; });
    var maxMonth = Math.max.apply(null, valid.map(function (r) { return Math.max(r.month, 0); }).concat([1]));
    var cheapest = valid.slice().sort(function (a, b) { return a.month - b.month; })[0];

    var list = $("compare-rows");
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
      cost.textContent = r.month == null ? "–" : krHel(r.month) + "/mån";
      top.append(name, cost);
      var sub = document.createElement("small");
      sub.textContent = r.desc + (r.price != null ? " · " + ore(r.price) + "/kWh" : "");
      var bar = document.createElement("div");
      bar.className = "cmp-bar";
      var fill = document.createElement("i");
      fill.style.width = r.month == null ? "0" : Math.max(2, Math.max(r.month, 0) / maxMonth * 100) + "%";
      bar.appendChild(fill);
      li.append(top, sub, bar);
      list.appendChild(li);
    });

    var out = $("compare-summary");
    out.textContent = "";
    if (!monthKwh) {
      out.textContent = "Fyll i hur långt du kör per månad.";
    } else if (smart == null) {
      out.textContent = "Morgondagens priser behövs för att räkna på smart laddning i natt. De publiceras runt kl. 13.";
    } else {
      // Jämför med ditt fasta pris om det är ifyllt, annars med rörligt månadspris.
      var worst = s.fixed ? rows[2] : rows[1];
      var b1 = document.createElement("strong");
      if (worst.month != null && rows[0].month <= worst.month) {
        var diff = worst.month - rows[0].month;
        b1.textContent = krHel(diff) + " i månaden";
        out.append("Med dagens priser sparar du ungefär ", b1,
          " (" + krHel(diff * 12) + " per år) med timpris och smart laddning jämfört med " +
          (s.fixed ? "ditt fasta pris" : "rörligt månadspris") + ".");
      } else if (cheapest) {
        var d2 = rows[0].month - cheapest.month;
        b1.textContent = cheapest.name.toLowerCase();
        out.append("Med dagens priser är ", b1, " billigast, ungefär " + krHel(d2) +
          " i månaden billigare än timpris. Priserna varierar mycket, så jämför gärna en annan dag också.");
      }
    }
    $("compare-note").textContent = "Uppskattning för " + num(monthKwh, 0) + " kWh i månaden" +
      (s.losses ? " inkl. laddförluster" : "") + ", som om varje dag hade samma priser som idag. " +
      "Priserna är inkl. moms men utan nätavgift, energiskatt och elhandlarens påslag och månadsavgift, " +
      "som skiljer sig mellan elbolag.";
  }

  function kr2(v) {
    return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kr";
  }

  // Kostnad per mil: elbil (smart laddning och ladda nu) mot bensinbil.
  function renderPerMil(slots, s, smartSpot) {
    var now = Date.now();
    var withVat = { power: s.power, vat: true, fees: 0 };
    var current = slots.filter(function (sl) {
      return sl.start.getTime() <= now && sl.end.getTime() > now;
    })[0];
    var kwhPerMil = s.kwhPerMil / (s.losses ? LOSS_FACTOR : 1);
    var grid = s.grid / 100;
    var rows = [
      { name: "Elbil, smart laddning", spot: smartSpot },
      { name: "Elbil, laddar nu", spot: current ? effectivePrice(current.spot, withVat) : null },
      { name: "Bensinbil", petrol: true }
    ];
    rows.forEach(function (r) {
      if (r.petrol) {
        r.perMil = s.petrol && s.lpm ? s.petrol * s.lpm : null;
        r.desc = num(s.lpm, 2) + " l/mil · " + kr2(s.petrol) + "/l";
      } else {
        r.perMil = r.spot == null ? null : (r.spot + grid) * kwhPerMil;
        r.desc = num(kwhPerMil, 2) + " kWh/mil · " + (r.spot == null ? "–" : ore(r.spot + grid) + "/kWh totalt");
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
    var ev = rows[0].perMil != null ? rows[0] : rows[1];
    var petrol = rows[2];
    if (ev.perMil != null && petrol.perMil != null) {
      var diff = petrol.perMil - ev.perMil;
      var year = diff * s.milPerMonth * 12;
      var b = document.createElement("strong");
      if (diff > 0) {
        b.textContent = kr2(diff) + " billigare per mil";
        out.append("Elbilen är ", b, " än bensinbilen" +
          (s.milPerMonth ? " – ungefär " + krHel(year) + " per år med " + num(s.milPerMonth * 12, 0) + " mil om året." : "."));
      } else {
        b.textContent = kr2(-diff) + " dyrare per mil";
        out.append("Med dagens priser är elbilen ", b, " än bensinbilen.");
      }
    }
    $("permil-note").textContent = "Endast drivmedel – inte skatt, försäkring eller service. " +
      "Elpriset är inkl. moms" + (s.losses ? " och laddförluster" : "") +
      ". Körsträckan per år hämtas från Mil/månad i jämförelsen ovan.";
  }

  // ---------- Uppstart ----------

  function refresh(force) {
    var s = readSettings();
    var today = stockholmDate(new Date());
    if (!force && s.area === currentArea && today === loadedForDate && currentSlots && currentSlots.hasTomorrow) {
      render();
      return;
    }
    if (s.area !== currentArea) {
      currentSlots = null;
      $("results").hidden = true;
      setStatus("Hämtar elpriser för " + s.area + "…");
    }
    var area = s.area;
    if (force) cache = {};
    loadPrices(area).then(function (data) {
      if (readSettings().area !== area) return; // användaren hann byta område
      currentArea = area;
      currentSlots = data;
      loadedForDate = data.today;
      setStatus("");
      render();
    }).catch(function (err) {
      if (readSettings().area !== area) return;
      currentArea = null;
      currentSlots = null;
      $("results").hidden = true;
      setStatus("Kunde inte hämta elpriserna just nu (" + err.message + "). Försök igen om en stund.", true);
    });
  }

  populateCars();
  restoreSettings();
  // Elområdessidor (t.ex. elpris-se3.html) startar alltid i sitt eget område.
  var pageArea = document.querySelector("[data-area]");
  if (pageArea) {
    var r = form.querySelector('input[name="area"][value="' + pageArea.getAttribute("data-area") + '"]');
    if (r) r.checked = true;
  }

  form.addEventListener("input", function (e) {
    if (e.target.name === "area") refresh(false);
    else render();
  });
  form.addEventListener("change", function (e) {
    if (e.target.name === "area") refresh(false);
  });
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  $("compare-form").addEventListener("input", function () { render(); });
  $("compare-form").addEventListener("submit", function (e) { e.preventDefault(); });
  $("permil-form").addEventListener("input", function () { render(); });
  $("permil-form").addEventListener("submit", function (e) { e.preventDefault(); });

  // Uppdatera beräkningen varje minut, och hämta nya priser när morgondagen
  // publiceras eller dygnet byts.
  var lastFetch = Date.now();
  setInterval(function () {
    var stale = currentSlots && !currentSlots.hasTomorrow && Date.now() - lastFetch > 15 * 60 * 1000;
    if (stale || stockholmDate(new Date()) !== loadedForDate) {
      lastFetch = Date.now();
      refresh(true);
    } else {
      render();
    }
  }, 60 * 1000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) render();
  });

  render();
  refresh(true);
})();
