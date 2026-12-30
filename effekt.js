/* Elladda – räknare för effektavgift och elbilsladdning. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var NIGHT_BASE = 1; // kW som huset drar på natten utöver laddningen

  function num(id, def) {
    var v = parseFloat(String($(id).value).replace(",", "."));
    return isFinite(v) && v >= 0 ? v : def;
  }
  function kr(v) { return Math.round(+v.toFixed(6)).toLocaleString("sv-SE") + "\u00a0kr"; }
  function kw(v) { return v.toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + "\u00a0kW"; }

  function render() {
    if (!window.voltladdGiltiga($("ef-form"))) {
      $("ef-rows").textContent = "";
      return;
    }
    var price = num("ef-price", 50);
    var top = num("ef-top", 5);
    var charge = parseFloat($("ef-power").value);
    var night = $("ef-night").checked;
    var base0 = Math.min(NIGHT_BASE, top); // huset drar aldrig mer på natten än sin egen topp
    var nightPeak = (base0 + charge) * (night ? 0.5 : 1);
    var rows = [
      ["Utan elbil", top, "Husets egen topp"],
      ["Laddar samtidigt som husets topp", top + charge, "T.ex. direkt när du kommer hem, medan spis och tvätt är igång"],
      ["Laddar på natten", Math.max(top, nightPeak),
        night ? "Nattimmar räknas till halva effekten" : "Natten räknas som vanliga timmar"],
      ["Laddar på natten med 3,7\u00a0kW", Math.max(top, (base0 + 3.7) * (night ? 0.5 : 1)),
        "Lägre laddeffekt, t.ex. via laddboxens app"]
    ];
    if (charge <= 3.7) rows.pop(); // laddar redan med så låg effekt: inget att sänka
    var base = top * price, max = (top + charge) * price;
    var list = $("ef-rows");
    list.innerHTML = "";
    var best = rows.slice(1).reduce(function (a, r) { return r[1] < a[1] ? r : a; });
    rows.forEach(function (r, i) {
      var cost = r[1] * price, extra = cost - base; // avrundas först när den visas
      var li = document.createElement("li");
      if (i > 0 && r === best) li.className = "best";
      var t = document.createElement("div"); t.className = "cmp-top";
      var n = document.createElement("span"); n.className = "cmp-name"; n.textContent = r[0];
      var c = document.createElement("strong"); c.textContent = kr(cost) + "/mån";
      t.append(n, c);
      var s = document.createElement("small");
      s.textContent = "Topp " + kw(r[1]) + (i ? " · " + (extra > 0.005 ? (extra < 1 ? "mindre än 1\u00a0kr" : "+" + kr(extra)) + "/mån, " + (extra * 12 < 1 ? "mindre än 1\u00a0kr" : kr(extra * 12)) + "/år" : "ingen ökning") : "") + " – " + r[2];
      var bar = document.createElement("div"); bar.className = "cmp-bar";
      var fill = document.createElement("i"); fill.style.width = (max ? cost / max * 100 : 0) + "%";
      bar.appendChild(fill);
      li.append(t, s, bar);
      list.appendChild(li);
    });
  }
  $("ef-form").addEventListener("input", render);
  $("ef-form").addEventListener("change", render);
  render();
})();
