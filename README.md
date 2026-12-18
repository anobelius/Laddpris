# Voltladd

Statisk sajt (HTML, CSS, JavaScript) som visar dagens elpriser och räknar ut vad det kostar att ladda elbilen – och när det är billigast idag och i natt. Publiceras med GitHub Pages på https://voltladd.se.

## Filer

- `app.js` – hämtning av priser från elprisetjustnu.se och alla beräkningar
- `cars.js` – billistan (batteri, förbrukning, största AC-effekt `ac`, `fas: 1` för 1-fasbilar och ungefärlig snabbladdningstid 10–80 % `dc`). Alla bilar får en egen sida; `popular: true` visar bilen bland "Populära bilar" på startsidan. `VOLTLADD_PHEV` i samma fil är laddhybriderna: de syns som egen grupp i bilvalen (inte i snabbladdning och elbil eller bensinbil) men får inga egna sidor; `fas: 2` = tvåfasladdare
- `imorgon.js`, `effekt.js`, `brf.js`, `laddbox.js`, `snabb.js`, `elbensin.js`, `elhistorik.js`, `phev.js` – kalkylatorerna på respektive sida. `phev.js` har egna ungefärliga värden för Volvo V60 T6, XC60 T8 och XC90 T8 (finns också i `scripts/bygg.js` för tabellen)
- `bilar/<id>.webp` och `bilar/<id>-s.webp` – bilfoton (frilagda, med skugga och tonade rutor). Fotograf och licens finns i `scripts/bilder.json`
- `style.css` – design
- `index.html`, `elpris-se1–4.html`, `elpris-imorgon.html`, `ladda-<bil>.html`, `bilar.html`, `guide.html`, `laddbox.html`, `effektavgift.html`, `ladda-bostadsratt.html`, `elpris-historik.html`, `volvo-laddhybrid.html`, `om.html`, `bildkallor.html`, `404.html`, `sitemap.xml`, `bilder.js` – **genereras** av `scripts/bygg.js`
- `robots.txt`, `site.webmanifest`, `favicon.svg`, `CNAME`, `.nojekyll` – statiska filer
- `og.png`, `apple-touch-icon.png`, `icon-*.png` – genereras av `scripts/bilder.js`

## Elprishistorik

`data/elpris.json` har dygnets snittpris (öre/kWh exkl. moms) per elområde sedan 2022-01-01. `node scripts/historik.js` hämtar det som saknas från elprisetjustnu.se (och de tre senaste dagarna på nytt). GitHub Actions (`.github/workflows/elpris.yml`) kör det plus `bygg.js` varje dag efter kl. 13 och committar till main. Den kan också köras manuellt under fliken Actions → "Uppdatera elprishistorik" → Run workflow. Sidan `elhistorik.js` hämtar själv in dagar som saknas i filen.

## Ändra innehåll

Redigera texterna i `scripts/bygg.js` (inte HTML-filerna direkt) och kör:

```sh
node scripts/bygg.js     # skriver om HTML-sidorna och sitemap.xml
node scripts/bilder.js   # bara om ikoner/delningsbild ändrats (kräver Playwright)
node scripts/delningsbilder.js [id ...]  # delningsbild per bil i og/<id>.jpg (kräver Playwright), kör före bygg.js för nya bilar
```

Inget byggsteg behövs på servern – de genererade filerna committas.

## Affiliatelänk

Knapparna "Jämför elavtal" (`compare-btn`) och laddboxknappen (`laddbox-btn`) har `href="#"` som platshållare. Byt `href` i `scripts/bygg.js` (elavtal i funktionen `ad()`, laddbox där `laddbox-btn` står) och kör byggskriptet.

## Ljust/mörkt läge

Knappen i sidhuvudet sätter `data-theme` på `<html>` och sparar valet i `localStorage` (`voltladd-theme`). Utan sparat val följs enhetens inställning. Mörka färger ligger under `html[data-theme="dark"]` i `style.css`.

CSS och JS länkas med `?v=<hash>` så att besökare får nya versioner direkt.
