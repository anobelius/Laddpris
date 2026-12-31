# Elladda

Statisk sajt (HTML, CSS, JavaScript) som visar dagens elpriser och räknar ut vad det kostar att ladda elbilen – och när det är billigast idag och i natt. Publiceras med GitHub Pages på https://www.elladda.nu (elladda.nu utan www skickas vidare dit av GitHub Pages; huvudadressen styrs av filen CNAME). Den gamla adressen elladd.nu skickas vidare hit från repot anobelius/elladd-redirect.

## Filer

- `app.js` – hämtning av priser från elprisetjustnu.se och alla beräkningar
- `cars.js` – billistan (batteri, förbrukning, största AC-effekt `ac`, `fas: 1` för 1-fasbilar och ungefärlig snabbladdningstid 10–80 % `dc`). Alla bilar får en egen sida; `popular: true` visar bilen bland "Populära bilar" på startsidan.
- `jamfor.js` – jämförelsen av två eller tre bilar på `jamfor-elbilar.html`. Bilarna ligger efter # i adressen
- `imorgon.js`, `effekt.js`, `brf.js`, `laddbox.js`, `snabb.js`, `elbensin.js`, `elhistorik.js` – kalkylatorerna på respektive sida
- `laddstationer.js` – kartan på `laddstationer.html`. Apple Kartor (MapKit JS) visas på www.elladda.nu; nyckeln `APPLE_KARTA` i `scripts/bygg.js` är publik, gäller bara den domänen och hanteras på https://developer.apple.com/account/resources/services/maps-tokens. Går Apples karta inte att ladda, eller på en annan adress, visas reservkartan (MapLibre GL 5 i `vendor/maplibre/`, BSD-licens, laddas först när kartan syns eller besökaren söker – sökvägen står i `data-lib` på `#ls-map`; kartstilar från OpenFreeMap – gratis, ingen nyckel, kommersiell användning tillåten; ortsökning via Nominatim)
- `omrade.js` – elområdesväljaren (kalkylatorn, elpris imorgon och elprishistorik): klickbar Sverigekarta och spotpriset just nu i alla elområden. Kartan ligger i `scripts/elomraden.json` (Natural Earth via entsoe-py, MIT – se `scripts/elomraden-LICENSE.txt`) och ritas in av `scripts/bygg.js`
- `prisgraf.js` – prisgrafen i kalkylatorn och på elpris imorgon: SVG-linje per kvart med färg efter pris, markering för nu och bästa laddfönster, visare med pris och tid
- `bilder/<bild>.webp` och `bilder/<bild>-liten.webp` – frilagda bilbilder (600 och 176 px breda), kopplade med `bild` i `cars.js`.
- `style.css` – design
- `typsnitt/` – Schibsted Grotesk (SIL OFL, se `LICENSE.txt`), nedskuret till vikterna 500–800 och de tecken sajten använder. Används till rubriker och stora siffror, brödtexten använder enhetens eget typsnitt
- `index.html`, `elpris-se1–4.html`, `elpris-imorgon.html`, `ladda-<bil>.html`, `bilar.html`, `guide.html`, `laddbox.html`, `effektavgift.html`, `ladda-bostadsratt.html`, `elpris-historik.html`, `om.html`, `404.html`, `sitemap.xml` – **genereras** av `scripts/bygg.js`
- Adresserna visas utan `.html` (t.ex. `www.elladda.nu/bilar`); GitHub Pages serverar `bilar.html` på `/bilar`. `bygg.js` skriver om alla interna länkar, canonical och sitemap därefter. Gamla `.html`-länkar fungerar fortfarande.
- `scripts/sidor-datum.json` – senaste innehållsändring per sida (för `lastmod` i sitemap). Skrivs av `bygg.js`; committa den tillsammans med sidorna.
- `robots.txt`, `site.webmanifest`, `CNAME`, `.nojekyll` – statiska filer
- `og.png`, `favicon.svg`, `apple-touch-icon.png`, `icon-*.png`, `favicon.ico` (16/32/48 px) och `favicon-96.png` – genereras av `scripts/bilder.js` (Google vill ha en favikon på minst 48 px)

## Elprishistorik

`data/elpris.json` har dygnets snittpris (öre/kWh exkl. moms) per elområde sedan 2022-01-01. `node scripts/historik.js` hämtar det som saknas från elprisetjustnu.se (och de tre senaste dagarna på nytt). GitHub Actions (`.github/workflows/elpris.yml`) kör det plus `bygg.js` varje dag efter kl. 13 och committar till main. Den kan också köras manuellt under fliken Actions → "Uppdatera elprishistorik" → Run workflow. Sidan `elhistorik.js` hämtar själv in dagar som saknas i filen.

`data/laddstationer.json` har alla laddstationer för elbil i Sverige från OpenStreetMap (© OpenStreetMap-bidragsgivare, ODbL). `node scripts/laddstationer.js` hämtar dem via Overpass API (med reservservrar; misslyckas alla försöker den igen efter 2 och 5 minuter). GitHub Actions (`.github/workflows/laddstationer.yml`) kör det varje måndag och committar bara datafilen. Kan köras manuellt under Actions → "Uppdatera laddstationer" → Run workflow. Kartan räknar avstånd i webbläsaren, så besökarens position skickas aldrig någonstans.

`data/dygn-2026.json` är elpriset timme för timme i snitt under året och används på sidan När är elen billigast. I januari: kör `node scripts/dygn.js 2027` när året är slut, byt filnamn och år i `scripts/bygg.js` (DYGN och HELG) och bygg om.

## Ändra innehåll

Redigera texterna i `scripts/bygg.js` (inte HTML-filerna direkt) och kör:

```sh
node scripts/bygg.js     # skriver om HTML-sidorna och sitemap.xml
node scripts/bilder.js   # bara om ikoner/delningsbild ändrats (kräver Playwright)
```

Inget byggsteg behövs på servern – de genererade filerna committas.

Vid varje push och pull request kör GitHub Actions (`.github/workflows/kontroll.yml`) `bygg.js`, kontrollerar att de committade filerna är exakt det bygget skriver (alltså att ingen glömt köra bygget eller redigerat HTML direkt) och letar efter trasiga interna länkar och #ankare med `node scripts/kolla-lankar.js`. Länkkollen kan också köras lokalt innan du committar.

Lighthouse (`.github/workflows/lighthouse.yml`, inställningar i `lighthouserc.json`) mäter prestanda, tillgänglighet, bästa praxis och SEO på sex representativa sidor vid push till main och i pull requests. Under 95 i tillgänglighet eller SEO, eller under 90 i bästa praxis, stoppar körningen. Prestanda ger bara en varning (gräns 90, kartsidan 60) eftersom GitHubs maskiner varierar i fart. Poängen syns i körningens sammanfattning och hela rapporterna kan laddas ner under "Artifacts". Lokalt: `npx @lhci/cli@0.15 autorun`.

Dependabot (`.github/dependabot.yml`) kollar en gång i månaden om det finns nya versioner av de GitHub Actions som workflowerna använder och öppnar i så fall en PR. MapLibre i `vendor/` och versionen av `@lhci/cli` i `lighthouse.yml` ser den inte – de uppdateras för hand.

## Affiliatelänk

Annonsrutorna med knapparna "Jämför elavtal" (`compare-btn`) och "Jämför laddboxar" (`laddbox-btn`) visas bara när länken är ifylld. Länkarna står i objektet `AFFILIATE` överst i `scripts/bygg.js` (`elavtal` och `laddbox`). Så länge de är tomma visas inga annonsrutor alls. Fyll i länken och kör byggskriptet.

## Ljust/mörkt läge

Knappen i sidhuvudet sätter `data-theme` på `<html>` och sparar valet i `localStorage` (`voltladd-theme`). Utan sparat val följs enhetens inställning. Mörka färger ligger under `html[data-theme="dark"]` i `style.css`.

CSS och JS länkas med `?v=<hash>` så att besökare får nya versioner direkt.
