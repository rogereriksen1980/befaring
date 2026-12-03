# Befaring – eiendomsgrenser, koordinater og høyde (NN2000)

Mobil webapp (kan legges på hjemskjermen på iPhone) for befaring:

- **Kart** fra Kartverket (topo, gråtone, raster, flyfoto) med **eiendomsgrenser, grensepunkter og matrikkelnumre** (matrikkelkart WMS). Bygninger kan slås på.
- **GPS-posisjon** vist i **EUREF89 UTM 32/33/35**, **NTM sone 5–30** eller geografiske grader.
- **Høyde NN2000** fra Kartverkets terrengmodell (DTM 1 m) der du står, pluss GPS-høyde.
- **Lokal kalibrering** mot kjent punkt (grensemerke, fastmerke, punkt fra fil): forskyvning i grunnriss og/eller høyde, med midling over 10–60 sek.
- **Lagre punkter** med midling, navn og merknad. Eksport til **CSV** (Excel), **SOSI**, **KOF** og **GeoJSON**, og deling rett fra iPhone (e-post, Filer, Teams …).
- **Import** av **SOSI (.sos)**, **KOF (.kof)**, GeoJSON og CSV. Koordinatsystemet leses fra filen (SOSI `KOORDSYS`, KOF `01`-linje) og kan overstyres. Filene blir liggende i appen til du fjerner dem.
- **Utsetting/finn punkt**: trykk på et punkt og velg «Sett som mål». Da ser du avstand, retningspil, nord/øst-differanse og høydeforskjell. Trykk på pila for kompassmodus.
- Trykk hvor som helst i kartet for å se koordinat, terrenghøyde og hvilken eiendom (gnr/bnr) punktet ligger på.

## Nøyaktighet – viktig

- iPhone-GPS gir vanligvis **±3–10 m** i grunnriss. Med lokal kalibrering mot et kjent punkt like ved blir det ofte **±0,5–2 m** i en periode, men det er ikke landmålingskvalitet.
- iPhone-høyden er bare omtrent over havet (Apples egen modell), ikke NN2000. Kalibrer derfor høyden mot et kjent NN2000-punkt eller mot terrengmodellen på åpen, flat mark. Hold telefonen likt når du kalibrerer og når du måler.
- Kalibreringen gjelder **lokalt (noen hundre meter)** og i **kort tid** (GPS-feilen endrer seg i løpet av minutter). Kalibrer på nytt jevnlig.
- Eiendomsgrensene i matrikkelen har varierende nøyaktighet. Trykk i kartet for å se nøyaktighetsklassen. Ved tvil om grenser: bruk landmåler eller oppmålingsforretning.

## Publisere på GitHub Pages (gratis, https)

GPS i nettleseren krever https. Slik gjør du det uten å installere noe:

1. Lag en gratis konto på <https://github.com> hvis du ikke har en.
2. Klikk **New repository**. Gi det navn, f.eks. `befaring`, velg **Public** og klikk **Create repository**.
3. Klikk **uploading an existing file** og dra inn disse filene fra mappen:
   `index.html`, `app.js`, `sosi.js`, `style.css`, `sw.js`, `manifest.webmanifest`, `icon.svg`
   (mappen `eksempler` er valgfri). Klikk **Commit changes**.
4. Gå til **Settings → Pages**. Under *Branch* velger du `main` og `/ (root)`, og klikker **Save**.
5. Etter 1–2 minutter ligger appen på `https://<brukernavn>.github.io/befaring/`.
6. På iPhone: åpne lenken i **Safari**, tillat posisjon, og velg **Del → Legg til på Hjem-skjerm**.

> Merk: Et offentlig repository betyr at koden er synlig for andre (ikke dataene dine, de ligger bare på telefonen). Måledata og innlastede filer lagres lokalt i Safari på telefonen. Eksporter jevnlig. Sletter du nettstedsdata i Safari, forsvinner de.

**Oppdatere senere:** last opp de endrede filene til samme repository. Appen henter nyeste versjon neste gang den åpnes med nett.

**iPhone-innstillinger:** Innstillinger → Personvern → Posisjonstjenester → Safari-nettsteder → «Ved bruk» + **Nøyaktig posisjon** på.

## Teste lokalt på PC

```powershell
py -m http.server 8765
```

Åpne <http://localhost:8765>. På PC er GPS-en upresis, men import og kart kan testes. Testfiler ligger i `eksempler/`.

## Teknisk

- Ren HTML/JS uten byggesteg. Bruker Leaflet 1.9.4 og proj4js 2.11 fra unpkg.
- Kart: `cache.kartverket.no` (WMTS) og `wms.geonorge.no/skwms1/wms.matrikkelkart` / `wms.nib`.
- Høyde: `ws.geonorge.no/hoydedata/v1/punkt`. Eiendom: `ws.geonorge.no/eiendom/v1/punkt`.
- Koordinatsystemer: UTM = EPSG:258xx, NTM = EPSG:51xx (tmerc, lat0 58°, lon0 = sone + 0,5°, x0 100 000, y0 1 000 000).
- SOSI KOORDSYS-koder: 22/23/25 = UTM 32/33/35, 205–230 = NTM 5–30 (f.eks. 210 = NTM10, som i Kartverkets matrikkeluttak; 105–130 godtas også), 84 = geografisk.
- SOSI: PUNKT, KURVE, BUEP (tegnes som sirkelbue), FLATE (bygges fra REF, med hull), TEKST (påskrift), SYMBOL. Reguleringsformål fargelegges etter RPAREALFORMÅL, teiger merkes med gnr/bnr.
- Punkter og etiketter fra store filer (over 150) vises først fra zoomnivå 17. Trykk på en linje nær et knekkpunkt for å få knekkpunktets eksakte koordinat.
