# SCOREBOARD Online

Výsledková tabuľa pre tablet na šírku. Biele čísla ukazujú body, krikľavozelené čísla sety.

## Spustenie na Macu

V priečinku projektu spusti `python3 -m http.server 8080 --bind 127.0.0.1` a otvor `http://localhost:8080`.

## Pridanie na tablet

Súbory aplikácie nahraj na statický web s HTTPS. Na Androide otvor jeho adresu v Chrome a v ponuke vyber inštaláciu alebo pridanie na plochu. Na iPade otvor adresu v Safari, vyber Zdieľať a Pridať na plochu. Ak prehliadač ponúkne možnosť Otvoriť ako webovú aplikáciu, zapni ju. Tablet otoč na šírku.

## Ovládanie

- Ťukni na **Zapnúť mikrofón** a povoľ ho. Body hlás vždy zľava doprava ako dve čísla za sebou. „Jedna nula“ nastaví 1 : 0, „jedna jedna“ nastaví 1 : 1 a „desať osem“ nastaví 10 : 8.
- „Sety dva jeden“ nastaví sety na 2 : 1. Stav bodov a setov sa zadáva samostatne.
- Ľavá polovica každého veľkého čísla uberie jeden bod, pravá pridá jeden. Ručne opravené číslo zostane sivé do ďalšieho hlasového zadania bodov. Ťuknutím na malé číslo otvoríš ručnú úpravu setov. **Späť** vráti poslednú zmenu v otvorenej aplikácii. **Nový zápas** po potvrdení vynuluje body aj sety.
- Tabuľa si pamätá posledný stav v danom prehliadači. Po prvom načítaní a uložení súborov funguje ručné ovládanie aj bez internetu. Dostupnosť rozpoznávania slovenčiny a automatického obnovenia počúvania závisí od prehliadača a hlasovej služby. Hlasová služba môže vyžadovať pripojenie.

## Mená a história

Pred prvým bodom s prázdnymi menami povedz „Michal Stano“. Michal sa zobrazí vľavo a Stano vpravo. Povely „hráči Michal Stano“ a „hráči Michal Novák proti Stano Bielik“ fungujú aj pri oprave mien. Mená môžeš upraviť aj ťuknutím na horné štítky.

Set sa ukončí po dosiahnutí aspoň 11 bodov s náskokom dvoch. Podanie sa strieda po dvoch bodoch a od 10 : 10 po každom bode. Ak prvý podáva hráč vpravo, preklikni tlačidlo podania. Predvolené sú dva víťazné sety, výber 2, 3 alebo 4 sa zachová medzi zápasmi. Po výhre tabuľa 30 sekúnd ukazuje meno víťaza a potom zápas automaticky uloží. V **Výsledkoch** nájdeš históriu a **Stiahnuť CSV**. CSV importuj v Google Tabuľkách cez **Súbor → Importovať**. Obsahuje mená, dátum, sety, posledný stav bodov a víťaza. Pre budúci rebríček používaj pri každom hráčovi rovnaké meno.

## Spoločná história na serveri

Spusti `node server.mjs` pomocou Node.js 22 alebo novšieho a otvor `http://localhost:8080`. Na nasadenie pre tablety sprístupni server cez HTTPS pomocou reverzného proxy a obmedz prístup na klubovú sieť alebo prihlásených používateľov na úrovni proxy. Server predvolene počúva iba lokálne. Nastavenia `SCORE_HOST`, `PORT` a `SCORE_DATA_DIR` umožňujú zmeniť adresu, port a priečinok výsledkov. Použi jednu inštanciu servera a trvalý disk pre súbor `results.json`.

Keď je server dostupný, aplikácia odošle uložené výsledky automaticky. Ak spojenie vypadne, skúsi odoslanie pri obnovení siete alebo pri ďalšom otvorení histórie. Pri statickom hostingu zostávajú výsledky v zariadení a dá sa stiahnuť CSV.

Ručné opravy bodov sa ukladajú s časom, stranou, hodnotou pred a po oprave a stavom setov. Vrátenie ručnej opravy cez **Späť** sa zaznamená tiež. Po uložení zápasu nájdeš záznam v histórii aj v CSV.


## Excel a e-mail

Vo **Výsledkoch** vyber **Stiahnuť Excel** pre súbor .xlsx alebo **Odoslať e-mailom** pre zdieľanie Excelu. Ak prehliadač ponúka zdieľanie súborov, vyber poštovú aplikáciu. Inak sa stiahne súbor .eml s vyplneným predmetom „Zapasy Stilny Tenis“ a dátumom, do ktorého je vložený Excel. Otvor ho v poštovej aplikácii a doplň príjemcu. V Gmaile cez web môžeš Excel stiahnuť a priložiť k novej správe.

Vlajky v spodnej lište prepínajú angličtinu a slovenčinu vrátane mikrofónu. Predvolená je angličtina a výber zostáva uložený v prehliadači.
