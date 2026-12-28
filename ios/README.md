# Elladda för iPhone

- `Shared/` räknar och hämtar elpriser, och delas av appen och widgeten. `cars.json` skrivs av `node ios/scripts/bilar.js` från `cars.js`.
- `App/` är de fem flikarna. `Widget/` är widgeten. `Tests/` jämför uträkningarna med sajtens egen kod.
- Xcode-projektet skrivs av [XcodeGen](https://github.com/yonaskolb/XcodeGen): `cd ios && xcodegen`.
- Varje ändring byggs och testas av `.github/workflows/ios.yml`. Står det `[testflight]` i committexten skickas appen till TestFlight i stället.
- Ändras en hemlighet på GitHub behövs en ny körning. En omstart av en gammal använder det gamla värdet.

## Presstest av kartan

Varje bygge kör `MapModel.stress`, som byter flik, zoomar och väljer stationer 150 gånger. Raden `STRESS` i loggen visar
minnet, hur många kartor som har skapats (alltid en) och hur lång tid det längsta steget tog.

Stationerna grupperas av `StationGroups`, inte av MapKit, som låste appen i flera sekunder med 3 500 nålar.

## Nätbolagens effektavgifter

`Shared/natbolag.json` skrivs av `node ios/scripts/bilar.js` från listan i sajtens `app.js`. När priserna ändras där
(oftast vid årsskiftet) körs skriptet igen, och en ny version av appen skickas.
