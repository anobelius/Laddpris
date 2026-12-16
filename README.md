# Voltladd

Statisk sajt (HTML, CSS, JavaScript) som visar dagens elpriser och räknar ut vad det kostar att ladda elbilen – och när det är billigast idag och i natt. Publiceras med GitHub Pages på https://voltladd.se.

## Filer

- `app.js` – hämtning av priser från elprisetjustnu.se och alla beräkningar
- `cars.js` – billistan (batteri, förbrukning). `popular: true` ger en egen bilsida
- `style.css` – design
- `index.html`, `elpris-se1–4.html`, `ladda-<bil>.html`, `bilar.html`, `guide.html`, `om.html`, `404.html`, `sitemap.xml` – **genereras** av `scripts/bygg.js`
- `robots.txt`, `site.webmanifest`, `favicon.svg`, `CNAME`, `.nojekyll` – statiska filer
- `og.png`, `apple-touch-icon.png`, `icon-*.png` – genereras av `scripts/bilder.js`

## Ändra innehåll

Redigera texterna i `scripts/bygg.js` (inte HTML-filerna direkt) och kör:

```sh
node scripts/bygg.js     # skriver om HTML-sidorna och sitemap.xml
node scripts/bilder.js   # bara om ikoner/delningsbild ändrats (kräver Playwright)
```

Inget byggsteg behövs på servern – de genererade filerna committas.

## Affiliatelänk

Knapparna "Jämför elavtal" har klassen `compare-btn` och `href="#"` som platshållare. Byt `href` i funktionen `ad()` i `scripts/bygg.js` och kör byggskriptet.
