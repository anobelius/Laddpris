/* Voltladd – elbilar. Delas av app.js (kalkylatorn) och scripts/bygg.js (bilsidorna).
 * Användbar batterikapacitet (kWh) och ungefärlig blandad förbrukning (kWh/mil),
 * avrundade värden. Förbrukningen är högre vintertid.
 * id:t sparas i besökarnas webbläsare och används i sidadresser – ändra det inte.
 * Alla bilar får en egen sida, ladda-<id>.html. popular: true visar bilen bland
 * "Populära bilar" på startsidan.
 * ac: största laddeffekt med växelström (kW) i standardutförande. fas: 1 betyder att
 * bilen bara laddar på en fas – då ger en laddbox på 3 × 16 A bara ca 3,7 kW.
 * dc: ungefärlig tid i minuter för snabbladdning 10–80 % under goda förhållanden,
 * avrundad till 5 minuter (tillverkarens uppgifter och oberoende tester).
 * kwh och mil är kontrollerade mot ev-database.org (dec 2026). Där en modell finns
 * med flera batterier avser värdet versionen som namnet anger. Bilarna som lades till
 * 2026-12-18 (fler Tesla, Mercedes-Benz, Volvo, Škoda, Audi och Toyota) har ungefärliga värden som
 * inte är kontrollerade mot ev-database.org – ses över i januari. */
window.VOLTLADD_CARS = [
  { id: "audi-a6-avant-e-tron", brand: "Audi", model: "A6 Avant e-tron", kwh: 94, mil: 1.6, ac: 11, dc: 20 },
  { id: "audi-a6-sportback-e-tron", brand: "Audi", model: "A6 Sportback e-tron", kwh: 94, mil: 1.5, ac: 11, dc: 20 },
  { id: "audi-e-tron-gt-quattro", brand: "Audi", model: "e-tron GT quattro", kwh: 97, mil: 2.0, ac: 11, dc: 20 },
  { id: "audi-q4-e-tron-45", brand: "Audi", model: "Q4 e-tron 45", kwh: 77, mil: 1.8, ac: 11, dc: 30, popular: true },
  { id: "audi-q4-sportback-e-tron-45", brand: "Audi", model: "Q4 Sportback e-tron 45", kwh: 77, mil: 1.75, ac: 11, dc: 30 },
  { id: "audi-q6-e-tron", brand: "Audi", model: "Q6 e-tron quattro", kwh: 95, mil: 2.0, ac: 11, dc: 20 },
  { id: "audi-q6-sportback-e-tron", brand: "Audi", model: "Q6 Sportback e-tron quattro", kwh: 95, mil: 1.9, ac: 11, dc: 20 },
  { id: "audi-q8-e-tron-55", brand: "Audi", model: "Q8 e-tron 55", kwh: 106, mil: 2.1, ac: 11, dc: 30 },
  { id: "bmw-i4-edrive40", brand: "BMW", model: "i4 eDrive40", kwh: 81, mil: 1.6, ac: 11, dc: 30 },
  { id: "bmw-i5-edrive40", brand: "BMW", model: "i5 eDrive40", kwh: 81, mil: 1.7, ac: 11, dc: 30 },
  { id: "bmw-ix-xdrive50", brand: "BMW", model: "iX xDrive50", kwh: 105, mil: 2.1, ac: 11, dc: 35 },
  { id: "bmw-ix1-xdrive30", brand: "BMW", model: "iX1 xDrive30", kwh: 65, mil: 1.7, ac: 11, dc: 30, popular: true },
  { id: "bmw-ix3", brand: "BMW", model: "iX3 (2021–2024)", kwh: 74, mil: 1.9, ac: 11, dc: 35 },
  { id: "bmw-ix3-50-xdrive", brand: "BMW", model: "iX3 50 xDrive", kwh: 109, mil: 1.7, ac: 11, dc: 20 },
  { id: "ford-explorer-extended-range", brand: "Ford", model: "Explorer Extended Range", kwh: 79, mil: 1.8, ac: 11, dc: 30 },
  { id: "ford-mustang-mach-e-extended-range", brand: "Ford", model: "Mustang Mach-E Extended Range", kwh: 91, mil: 1.9, ac: 11, dc: 40 },
  { id: "kia-ev3-long-range", brand: "Kia", model: "EV3 Long Range", kwh: 78, mil: 1.7, ac: 11, dc: 30, popular: true },
  { id: "kia-ev6-long-range", brand: "Kia", model: "EV6 Long Range", kwh: 80, mil: 1.8, ac: 11, dc: 20, popular: true },
  { id: "kia-ev9", brand: "Kia", model: "EV9", kwh: 96, mil: 2.2, ac: 11, dc: 25 },
  { id: "kia-niro-ev", brand: "Kia", model: "Niro EV", kwh: 65, mil: 1.7, ac: 11, dc: 45 },
  { id: "mercedes-benz-cla-250", brand: "Mercedes-Benz", model: "CLA 250+", kwh: 85, mil: 1.4, ac: 11, dc: 20 },
  { id: "mercedes-benz-eqa-250", brand: "Mercedes-Benz", model: "EQA 250+", kwh: 70, mil: 1.7, ac: 11, dc: 35, popular: true },
  { id: "mercedes-benz-eqb-250", brand: "Mercedes-Benz", model: "EQB 250+", kwh: 70, mil: 1.8, ac: 11, dc: 30 },
  { id: "mercedes-benz-eqe-300", brand: "Mercedes-Benz", model: "EQE 300", kwh: 89, mil: 1.7, ac: 11, dc: 30 },
  { id: "mercedes-benz-eqe-suv-350", brand: "Mercedes-Benz", model: "EQE SUV 350+", kwh: 89, mil: 1.9, ac: 11, dc: 30 },
  { id: "mercedes-benz-eqs-450", brand: "Mercedes-Benz", model: "EQS 450+", kwh: 108, mil: 1.8, ac: 11, dc: 30 },
  { id: "mercedes-benz-eqs-suv-450", brand: "Mercedes-Benz", model: "EQS SUV 450 4MATIC", kwh: 108, mil: 2.2, ac: 11, dc: 30 },
  { id: "polestar-2-long-range", brand: "Polestar", model: "2 Long Range", kwh: 79, mil: 1.7, ac: 11, dc: 30, popular: true },
  { id: "polestar-3-long-range", brand: "Polestar", model: "3 Long Range", kwh: 107, mil: 2.1, ac: 11, dc: 30 },
  { id: "polestar-4-long-range", brand: "Polestar", model: "4 Long Range", kwh: 94, mil: 1.9, ac: 11, dc: 30 },
  { id: "renault-megane-e-tech", brand: "Renault", model: "Megane E-Tech", kwh: 60, mil: 1.5, ac: 11, dc: 35 },
  { id: "skoda-elroq-50", brand: "Škoda", model: "Elroq 50", kwh: 52, mil: 1.6, ac: 11, dc: 25 },
  { id: "skoda-elroq-60", brand: "Škoda", model: "Elroq 60", kwh: 59, mil: 1.6, ac: 11, dc: 25 },
  { id: "skoda-elroq-85", brand: "Škoda", model: "Elroq 85", kwh: 77, mil: 1.7, ac: 11, dc: 30 },
  { id: "skoda-enyaq-60", brand: "Škoda", model: "Enyaq 60", kwh: 59, mil: 1.7, ac: 11, dc: 25 },
  { id: "skoda-enyaq-85", brand: "Škoda", model: "Enyaq 85", kwh: 77, mil: 1.8, ac: 11, dc: 30, popular: true },
  { id: "skoda-enyaq-coupe-85", brand: "Škoda", model: "Enyaq Coupé 85", kwh: 77, mil: 1.7, ac: 11, dc: 30 },
  { id: "tesla-model-3-long-range", brand: "Tesla", model: "Model 3 Long Range", kwh: 75, mil: 1.45, ac: 11, dc: 25, popular: true },
  { id: "tesla-model-3-performance", brand: "Tesla", model: "Model 3 Performance", kwh: 75, mil: 1.6, ac: 11, dc: 25 },
  { id: "tesla-model-3-rwd", brand: "Tesla", model: "Model 3 RWD", kwh: 57, mil: 1.4, ac: 11, dc: 25 },
  { id: "tesla-model-s-long-range", brand: "Tesla", model: "Model S Long Range", kwh: 95, mil: 1.75, ac: 11, dc: 30 },
  { id: "tesla-model-x-long-range", brand: "Tesla", model: "Model X Long Range", kwh: 95, mil: 2.1, ac: 11, dc: 30 },
  { id: "tesla-model-y-long-range", brand: "Tesla", model: "Model Y Long Range", kwh: 75, mil: 1.6, ac: 11, dc: 25, popular: true },
  { id: "tesla-model-y-performance", brand: "Tesla", model: "Model Y Performance", kwh: 75, mil: 1.75, ac: 11, dc: 25 },
  { id: "tesla-model-y-rwd", brand: "Tesla", model: "Model Y RWD", kwh: 60, mil: 1.6, ac: 11, dc: 25 },
  { id: "toyota-bz4x", brand: "Toyota", model: "bZ4X", kwh: 64, mil: 1.8, ac: 11, dc: 30 },
  { id: "toyota-bz4x-touring", brand: "Toyota", model: "bZ4X Touring", kwh: 74, mil: 1.9, ac: 11, dc: 30 },
  { id: "toyota-c-hr-plus", brand: "Toyota", model: "C-HR+", kwh: 74, mil: 1.6, ac: 11, dc: 30 },
  { id: "toyota-urban-cruiser", brand: "Toyota", model: "Urban Cruiser 61 kWh", kwh: 59, mil: 1.65, ac: 11, dc: 45 },
  { id: "volkswagen-id-3-pro", brand: "Volkswagen", model: "ID.3 Pro", kwh: 58, mil: 1.7, ac: 11, dc: 30 },
  { id: "volkswagen-id-4-pro", brand: "Volkswagen", model: "ID.4 Pro", kwh: 77, mil: 1.8, ac: 11, dc: 30, popular: true },
  { id: "volkswagen-id-7-pro", brand: "Volkswagen", model: "ID.7 Pro", kwh: 77, mil: 1.6, ac: 11, dc: 25, popular: true },
  { id: "volvo-ec40", brand: "Volvo", model: "EC40", kwh: 79, mil: 1.9, ac: 11, dc: 30 },
  { id: "volvo-es90", brand: "Volvo", model: "ES90", kwh: 88, mil: 1.7, ac: 11, dc: 20 },
  { id: "volvo-ex30-cross-country", brand: "Volvo", model: "EX30 Cross Country", kwh: 64, mil: 1.9, ac: 11, dc: 25 },
  { id: "volvo-ex30-extended-range", brand: "Volvo", model: "EX30 Extended Range", kwh: 65, mil: 1.8, ac: 11, dc: 25, popular: true },
  { id: "volvo-ex30-single-motor", brand: "Volvo", model: "EX30 Single Motor", kwh: 49, mil: 1.8, ac: 11, dc: 30 },
  { id: "volvo-ex40-xc40-recharge", brand: "Volvo", model: "EX40 / XC40 Recharge", kwh: 79, mil: 2.0, ac: 11, dc: 30, popular: true },
  { id: "volvo-ex40-single-motor", brand: "Volvo", model: "EX40 Single Motor", kwh: 67, mil: 1.8, ac: 11, dc: 30 },
  { id: "volvo-ex90", brand: "Volvo", model: "EX90", kwh: 107, mil: 2.1, ac: 11, dc: 30 }
];

/* Laddhybrider. Visas som egen grupp i bilvalen men får inga egna bilsidor
 * (de har en gemensam sida, volvo-laddhybrid.html). kwh är användbart batteri.
 * fas: 2 betyder att ombordladdaren använder två faser: på en laddbox med en fas
 * får bilen bara ca 3,7 kW. Värdena är ungefärliga för årsmodell 2023 och senare
 * och ska stämma med phev.js. */
window.VOLTLADD_PHEV = [
  { id: "volvo-v60-t6", brand: "Volvo", model: "V60 T6 (laddhybrid)", kwh: 14.7, mil: 1.9, ac: 6.4, fas: 2, phev: true },
  { id: "volvo-xc60-t8", brand: "Volvo", model: "XC60 T8 (laddhybrid)", kwh: 14.7, mil: 2.1, ac: 6.4, fas: 2, phev: true },
  { id: "volvo-xc90-t8", brand: "Volvo", model: "XC90 T8 (laddhybrid)", kwh: 14.7, mil: 2.4, ac: 6.4, fas: 2, phev: true }
];
