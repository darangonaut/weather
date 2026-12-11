# Weather AI

Počasie pre tvoje miesto a k nemu komentár od jednej zo štyroch postáv. Beží na
<https://weather.markuska.cz>.

- **Cynik** píše dennú recenziu s jednou hviezdičkou.
- **Konšpirátor** zakladá tajný spis.
- **Tréner** vylepí plagát.
- **Optimista** pošle pohľadnicu.

Každá postava pridá aj radu, čo si obliecť.

## Čo vie

- **Obloha podľa počasia:** farba hornej časti sa mení podľa skutočného počasia (jasno,
  oblačno, hmla, dážď, sneh, búrka) a podľa toho, či je deň alebo noc.
- **Priebeh dňa:** krivka teplôt za celý dnešok s bodom „teraz“. Pod ňou je vietor, vlhkosť
  a predpoveď na zajtra a pozajtra.
- **Poloha:** z GPS (názov miesta cez Nominatim) alebo vyhľadaním mesta (geocoding
  Open-Meteo). Ak sa človek presunie o viac ako 5 km, počasie sa obnoví.
- **6 jazykov:** sk, cs, en, de, es, fr. Jazyk sa berie z `?lang=`, z prehliadača alebo
  z prepínača dole. Gemini píše komentár priamo v zvolenom jazyku.
- **Zdieľanie:** obrázok 1080×1350 s počasím a komentárom sa nakreslí na canvas
  a pošle cez systémové zdieľanie (na desktope sa stiahne).
- **PWA:** dá sa nainštalovať a funguje offline. Posledné počasie a komentáre sú
  v localStorage 30 minút.

## Ako je to postavené

| Časť | Čo robí |
|---|---|
| `web/` | statická stránka bez frameworku a bez buildu (`index.html`, `app.js`, `i18n.js`, `app.css`, `sw.js`) |
| Open-Meteo, Nominatim | počasie a názov miesta, volá ich priamo prehliadač |
| `php/commentary.php` | `POST /api/commentary`: z čísel a WMO kódov poskladá prompt a zavolá Gemini (`gemini-2.5-flash`, pri chybe `gemini-2.5-flash-lite`) |

Klient posiela na server len čísla a kódy počasia, nie texty, takže prompt sa nedá podvrhnúť.
Kľúč `GEMINI_API_KEY` je na serveri v `/etc/weather/env`.

Písma (self-hosted v `web/fonts/`): Bricolage Grotesque a Hanken Grotesk pre rozhranie,
pre postavy Instrument Serif, Courier Prime, Anton a Caveat. Prehliadač stiahne písmo
postavy, až keď ju človek otvorí.

## Lokálne

```bash
cd web && php -S 127.0.0.1:8791 ../bin/dev-router.php
```

Bez kľúča `GEMINI_API_KEY` komentár vráti chybu, zvyšok stránky funguje.

## Nasadenie

```bash
./deploy.sh   # HOST a KEY z .deploy.env
```

`deploy.sh` skopíruje `web/` do dočasného priečinka a `bin/build.mjs` tam každému odkazu
na asset (v `index.html`, `app.css`, `app.js` a v zozname a názve cache v `sw.js`) dá
`?v=<prvých 8 znakov sha256 obsahu>`. Ručné `?v=` v `web/` netreba zvyšovať. Potom nahrá
nginx vhost (`nginx -t` + reload, pri chybe vráti pôvodný) a na konci overí, že stránka
vracia 200, `/api/commentary` z cudzieho pôvodu 403 a že sú tam bezpečnostné hlavičky.

Na serveri:

- `/var/www/weather/site` je statika (nginx root).
- `/var/www/weather/api` je PHP (pool `weather`, ondemand, v pokoji nezaberá RAM).
- nginx vhost je v [deploy/nginx-weather.markuska.cz.conf](deploy/nginx-weather.markuska.cz.conf).

## História

Pôvodne Next.js 16 + React (~1 MB JavaScriptu). Najprv bežal ako node server, potom ako
statický export s PHP endpointmi. V decembri 2026 bol prepísaný na vanilla JS s novým
dizajnom; stránka má teraz ~30 KB JavaScriptu.
