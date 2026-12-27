# Elladda för iPhone

- `Shared/` räknar och hämtar elpriser, och delas av appen och widgeten. `cars.json` skrivs av `node ios/scripts/bilar.js` från `cars.js`.
- `App/` är de fyra flikarna. `Widget/` är widgeten. `Tests/` jämför uträkningarna med sajtens egen kod.
- Xcode-projektet skrivs av [XcodeGen](https://github.com/yonaskolb/XcodeGen): `cd ios && xcodegen`.
- Varje ändring byggs och testas av `.github/workflows/ios.yml`. Står det `[testflight]` i committexten skickas appen till TestFlight i stället.
- Ändras en hemlighet på GitHub behövs en ny körning. En omstart av en gammal använder det gamla värdet.
