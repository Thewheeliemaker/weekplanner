# Weekplanner — Project Briefing

Dit document bevat alles wat je nodig hebt om verder te werken aan dit project. Plak het als eerste bericht in een nieuw gesprek.

*Laatst bijgewerkt: 18 november 2026*

## Wat is het?

Een gezinsplanner webapp voor het gezin van Rick: **Siem**, **Mare**, **Merel** en **Rick**. De app synchroniseert een fysiek weekbord met een digitale versie. Gebouwd als vanilla JS + Vite app, gehost op Vercel, met Supabase als database. **Het gezin gebruikt alleen iPhones**, als web-app op het beginscherm.

- **Productie**: https://weekplanner-lemon.vercel.app
- **GitHub**: Thewheeliemaker/weekplanner (pushen naar `main` = deploy naar productie)
- **Lokaal pad**: `C:\Users\Gebruiker\Weekplanner`
- **Dev server**: `npx vite --host --port 5174`. Lokaal bestaat `/api` niet: inloggen werkt dan zonder wachtwoordcheck, maar zonder Supabase-sessie geeft de database (door RLS) lege lijsten terug. Om te testen kun je nepdata in `localStorage` zetten (`wp-cache-entries`) plus een ongeldige Supabase-sessie, zodat de app de offline-cache gebruikt.

## Tech stack

- **Frontend**: vanilla JS (geen framework), Vite 8.3 als bundler, één `index.html` + `src/main.js` + `src/style.css`
- **Backend**: Vercel Serverless Functions (Node.js, ESM, in `/api/`)
- **Database**: Supabase (PostgreSQL) via `@supabase/supabase-js`, plus Supabase Auth (één gedeeld gezinsaccount)
- **Geplande taken**: Supabase `pg_cron` + `pg_net` (elke 5 min naar `/api/tick`), plus twee Vercel crons als vangnet
- **Push notifications**: Web Push via het `web-push` npm package (iOS: alleen in de app op het beginscherm)
- **AI**:
  - Officiële Anthropic SDK (`@anthropic-ai/sdk`) met Claude Opus 5.5 voor de roosterscan (`/api/ocr`). Die gebruikt gestructureerde JSON-uitvoer en terugval bij een weigering (`fallbacks: 'default'`).
  - Tekst-parsing (`/api/parse`) gebruikt nog een losse `fetch` met Claude Haiku 4.5.
- **Hosting**: Vercel Hobby (max 2 crons van 1x/dag, max 12 functions; nu 9 in gebruik)
- **Font**: Fredoka (Google Fonts), voor alles

## Bestandsstructuur

```
index.html            — volledige HTML (single page app)
src/
  main.js             — alle app-logica (~1900 regels)
  style.css           — alle styling met CSS custom properties
  supabase.js         — Supabase client init
  groceries.js        — boodschappen: afdelingen, herkenning, aantallen, suggesties (zonder DOM)
  aisleIcons.js       — iconen per afdeling (SVG)
  holidays.js         — Nederlandse feestdagen berekenen (gedeeld met api/)
api/
  auth.js             — wachtwoordcheck + limiet op inlogpogingen, geeft het agenda-token terug
  data.js             — CRUD op Supabase-tabellen (service key), push bij nieuwe items (per persoon gefilterd)
  digest.js           — ochtend-digest (Vercel cron, vangnet bij openen van de app, testknop)
  tick.js             — elke 5 min door pg_cron aangeroepen: herinneringen + digest
  backup.js           — backups maken, tonen en terugzetten
  parse.js            — AI tekst-parsing (snel toevoegen)
  ocr.js              — AI roosterscan: meerdere screenshots, alleen de gekozen persoon
  calendar.js         — ICS feed (token vereist)
  subscribe.js        — push aan- en afmelden per telefoon
  _lib/               — gedeelde helpers; geen routes, door het underscore-voorvoegsel
    auth.js           — checkPassword (constant-time, faalt dicht), calendarToken, tokensEqual
    digest.js         — runDigest(): opbouw digest + atomaire claim per dag
    reminders.js      — runReminders(): herinneringen die nu verstuurd moeten worden
    time.js           — datum/tijd in Europe/Amsterdam
    groceryArchive.js — archief van gewiste boodschappen
public/
  sw.js               — service worker: offline-cache (wp-shell-v2) + push
  manifest.json
  icon-v2.svg         — app-icoon (tabblad, logo in de app)
  apple-touch-icon-v2.png — iPhone-beginscherm (180×180, ondoorzichtig vierkant; iOS rondt zelf af)
  icon-v2-512.png
supabase/migrations/  — 001 t/m 010 (handmatig uitvoeren in de Supabase SQL Editor)
vercel.json           — Vercel cron-configuratie (vangnet voor de digest)
.env                  — Supabase URL + anon key + VAPID public key (lokaal)
```

## De app (mobiel)

**Onderin een tabbalk** met Vandaag, Week, Lijst en Bord. Het profiel zit achter het rondje met je initiaal rechtsboven. Rechtsonder staat een oranje **+**-knop met een menu: Afspraak, Avondeten, Boodschap, Rooster scannen.

1. **Vandaag** (startscherm op mobiel):
   - begroeting, weerkaart van vandaag, de afspraken van vandaag als grote kleurblokken (verjaardag en avondeten kleiner eronder);
   - **Morgen** met een eigen weerkaart;
   - een strip **Komende 7 dagen** (vandaag + 6 dagen vooruit) met het aantal afspraken, het weer en stipjes per persoon. Tik op een dag om naar de week te gaan.
2. **Week**:
   - per dag een lijst met kleurblokken en een weerlabel;
   - filterknoppen per persoon; de kop, de weekbalk en de namenbalk blijven staan tijdens het scrollen;
   - vegen links/rechts wisselt van week. Er is géén vegen-om-te-verwijderen: dat botste met het bladeren;
   - op desktop een tabel (kolommen = personen) met vaste kolomkoppen; desktop start op Week.
3. **Lijst**: boodschappen met afvinken. Het invoerveld met een vierkante +-knop staat vast onderaan (op mobiel net boven de tabbalk; de zwevende +-knop is hier verborgen). **Archief** (het klokje) toont gewiste boodschappen per wismoment, nieuwste eerst; tikken zet iets terug op de lijst.
   - **Afdelingen:** geen kopjes maar een eigen getekend icoon per rij (`src/aisleIcons.js`), in het vinkvakje; bij afvinken wordt het een groen vinkje, in winkelvolgorde met wat extra ruimte tussen de afdelingen. Automatisch herkend met een woordenlijst in `src/groceries.js`. Afgevinkt staat onderaan. Zelf een andere afdeling kiezen wordt per product onthouden voor het hele gezin.
   - **Aantal:** tik op het witte knopje met potlood en "1×" rechts in een rij om naam, aantal en afdeling aan te passen (de rest van de rij vinkt af). Typen kan ook: "2x melk" of "melk 2x". Tijdens het typen staat er in het invoerveld een klein knopje "1×" (tik = één meer, vanaf 2× met een − erbij), voor het laatst getypte product. Het aantal zit in `naam` ("Melk 2×"); er is geen aparte kolom.
   - **Toevoegen:** meerdere tegelijk met komma's (of een geplakte lijst), één suggestie in grijs in het veld zelf (eerst uit het archief, dan gangbare producten; Enter neemt hem over, de + voegt precies toe wat er getypt is, backspace haalt hem weg) en geen dubbele: staat iets al op de lijst, dan kies je: aantal verhogen of de dubbele verwijderen. Tijdens het typen is de tabbalk op mobiel verborgen (`body.is-typing`).
4. **Bord**:
   - **Fysiek bord:** items die digitaal zijn toegevoegd maar nog niet op het fysieke bord staan. Vinkje = "overgezet". Hier zit ook Rooster scannen.
   - **Mijn werkagenda** (alleen als de persoon dit aanzet): zie "Werkagenda-lijst" hieronder.
5. **Profiel**:
   - weergave: weer, verjaardagen, donker thema, en "Mijn werkagenda" aan/uit;
   - weer-locatie;
   - **Meldingen:** aan/uit per telefoon, plus wat je wilt krijgen;
   - ochtend-digest: aan/uit en tijdstip (06:00–09:30);
   - agenda-link en uitloggen.

**Afspraak bekijken en toevoegen:**
- **Tik op een item:** er schuift een paneel van onderen omhoog (op desktop een pop-up) met persoon, wanneer, notitie, herinnering, overlap, bord-status, Bewerken en Verwijderen.
- **Toevoegen en bewerken** openen als paneel over het huidige scherm (op desktop een venster in het midden), nooit bovenaan de week.
  - Volgorde van het formulier: Wat → Wie → Hoe vaak (Eenmalig, Wekelijks, Periode, Jaarlijks) → Datum → Tijd → Notitie → Herinnering.
  - "Zelf invullen" staat standaard op **Eenmalig** met de datum van vandaag (of de aangetikte dag).
  - Na opslaan sluit het paneel. De melding zegt wanneer het item staat, de week springt naar de juiste week en het nieuwe item licht kort op.
- **Toetsenbord:** het tekstveld wordt binnen dezelfde tik actief gemaakt, zodat iOS het toetsenbord meteen opent. Invoervelden zijn op mobiel 16px, zodat iOS niet inzoomt.

## Ontwerp

- **Stijl "kleurblokken"**: Fredoka, witte achtergrond (donker #1a1b1c), vlakke vlakken, rondingen van 10–14px.
- **Persoonskleuren** als CSS-variabelen (`--siem-bg/-ink/-dot` enz.), toegepast via de klassen `.p-Siem`, `.p-Mare`, `.p-Merel`, `.p-Rick`, `.p-Algemeen` en `.p-Eten`:
  - Siem: koraal/oranje
  - Mare: paars
  - Merel: roze
  - Rick: blauw
  - Algemeen: grijs
  - Avondeten: groen
  - Elk heeft een eigen donkere variant. Een item met twee personen wordt tweekleurig.
- **Eén app-kleur voor iedereen**: amber (`--accent`, licht #ba7517 / donker #fac775), net als het logo en de +-knop. De app kleurt **niet** mee met wie er inlogt; dat wilde de gebruiker uitdrukkelijk niet.
- **Thema is een eigen keuze**: "Donker thema" uit = altijd licht, aan = altijd donker. Het volgt niet de telefooninstelling. Het wordt toegepast via een inline script in `<head>` vóór de eerste weergave.
- **"Nog op het fysieke bord zetten"** = een klein oranje stipje (geen stippellijn meer; die vond de gebruiker onrustig).
- **Weericonen**: eigen inline SVG's (zon, half bewolkt, bewolkt, mist, motregen, regen, buien, sneeuw, onweer) via CSS-variabelen `--wx-sun/-cloud/-rain`. Geen emoji, want die verschillen per apparaat. De push-digest gebruikt wel emoji.
- **App-icoon (A2)**: amber vierkant met een wit kalenderblad met ringen en vier kleurblokjes in de persoonskleuren. Bestandsnamen met `-v2` voorkomen dat een oude versie uit de cache wordt getoond.
- **iPhone-marges**: `viewport-fit=cover` + `env(safe-area-inset-*)` voor de statusbalk, de home-balk en de afgeronde hoeken (tabbalk, +-knop, panelen).

## Datamodel (Supabase-tabellen)

### `entries` — alle afspraken
- `title`, `who` (Siem|Mare|Merel|Rick|Algemeen, of meerdere kommagescheiden), `category` (eten|bijzonder|null)
- `type`: wekelijks | jaarlijks | eenmalig | periode
- `weekday` (bij wekelijks), `date` (YYYY-MM-DD), `end_date` (bij periode/wekelijks)
- `time`, `note`, `reminder_minutes` (0/15/30/60/1440 of null), `birth_year` (bij jaarlijks = verjaardag)
- `skip_dates` (JSONB array), `source` (handmatig|foto|beschrijving)
- `op_fysiek_bord` (bool), `photo_id`, `created_at`
- ⚠ **Er is géén kolom `end_time`.** De roosterscan zet de eindtijd als "Tot HH:MM" in `note`.

### `boodschappen` — boodschappenlijst
- `naam`, `afgevinkt` (bool), `created_at`

### `favorieten` — niet meer in gebruik (januari 2027 uit de app gehaald, de rijen staan er nog)
- `naam`, `created_at`

### `photos` — geparkeerd
- `asset_url`, `uploaded_at`, `status`, `ai_summary`

### `settings` — key-value instellingen
- `id` (string key), `value` (JSONB), `updated_at`
- **Gezinsbreed**: `location`, `digest_optout` (array van namen), `digest_time` ("HH:MM"), `digest_last_sent` (datumstring), `grocery_archive` (`[{id, naam, at}]`, max 500; bijgehouden door `/api/data` bij wissen en ongedaan maken), `grocery_aisles` (`{product: afdeling-id}`, zelf gekozen afdelingen)
- **Per persoon** (`<Name>` = Siem/Mare/Merel/Rick):
  - `notify_pref_<Name>`: `'all'` | `'mine'` | `'none'` voor meldingen bij nieuwe afspraken. Geen rij = `'all'`.
  - `agenda_enabled_<Name>`: `true` als de persoon de werkagenda-lijst gebruikt. Standaard uit.
  - `agenda_done_<Name>`: `{ entryId: signature }` met de afgevinkte werkagenda-items.
- Schrijven altijd met de `upsert`-actie van `/api/data`. Een `update` op een rij die nog niet bestaat doet stilletjes niets.

### Alleen voor de server (geen policies, alleen bereikbaar met de service key)
- `push_subscriptions`: `endpoint` (uniek), `subscription` (JSON-tekst), `user_name`
- `backups`: `entries_json`, `entry_count`, `created_at` (wekelijks op zondag, 14 dagen bewaard)
- `api_usage`: `endpoint`, `created_at`. Gebruikt voor de AI-limiet (60 per uur; bij de roosterscan telt elke screenshot) en voor mislukte inlogpogingen (`auth_fail`)
- `reminder_log`: `entry_id` + `occurrence` (primary key), zodat elke herinnering maar één keer gaat
- Functie `claim_digest(p_day)`: claimt de digest van vandaag atomair, zodat hij nooit dubbel gaat

## Beveiliging en login

- **Login-scherm**: 4 knoppen (Siem/Mare/Merel/Rick) + wachtwoordveld. Het scherm staat standaard verborgen; wie al ingelogd is, gaat direct de app in en de wachtwoordcheck gebeurt op de achtergrond.
- **Flow**:
  1. De app stuurt een POST naar `/api/auth`, die het wachtwoord controleert tegen `APP_PASSWORD`.
  2. Daarna logt de app in bij Supabase Auth met `gezin@weekplanner.app` en **hetzelfde wachtwoord**.
- **Opslag**: `localStorage` houdt `wp-auth` (wachtwoord, nodig voor de API-calls), `wp-user` en `wp-cal-token` bij. Supabase bewaart zijn eigen sessie.
- **RLS (migratie 009)**: lezen mag alleen voor de rol `authenticated`. Alle schrijfacties lopen via `/api/*` met de service-role key; de anon key mag niets.
- **Supabase Auth-instellingen die zo moeten blijven**: Email-provider **aan**, "Allow new users to sign up" **uit**, anonieme logins **uit**.
- **Wachtwoord wijzigen = op twee plekken**: `APP_PASSWORD` op Vercel én het wachtwoord van het gezinsaccount in Supabase.
- **Agenda-feed**: `/api/calendar?token=…`. Het token is `CALENDAR_TOKEN` op Vercel; dat is ingesteld als willekeurige code van 64 tekens. Lekt de link uit, vervang dan alleen `CALENDAR_TOKEN`.
- **Limiet op inlogpogingen**: max 10 mislukte pogingen per 15 minuten.

## Meldingen

- **Iedereen** kan pushmeldingen aanzetten (Profiel → Meldingen → "Meldingen op deze telefoon"). Uitzetten meldt de telefoon af via `/api/subscribe` met `action: 'unsubscribe'`. Op iOS werkt push alleen in de app op het beginscherm.
- **Bij nieuwe afspraken** (per persoon, `notify_pref_<Name>`):
  - **Alles:** elke nieuwe afspraak;
  - **Alleen waar ik bij ben:** afspraken met je eigen naam of Algemeen;
  - **Geen.**
- **Hoe de server verstuurt**: `api/data.js` maakt per abonnee één melding over de items die voor die persoon relevant zijn. Wie iets toevoegt, krijgt er zelf geen melding van. Een roosterscan wordt één samenvattende melding. De melding binnen de app volgt dezelfde voorkeur.
- **Herinneringen** gaan altijd alleen naar de personen van het item (bij Algemeen naar iedereen). De digest heeft een eigen aan/uit-knop.
- **App-icoon-badge**: het aantal nieuwe items voor het fysieke bord, plus de openstaande werkagenda-items, maar alleen als de persoon die lijst aan heeft staan.

## Werkagenda-lijst (Bord → "Mijn werkagenda")

Dit is bedoeld voor Siem: alles waar hij bij moet zijn, moet hij in de rooster-app van zijn werk blokken, zodat hij daar niet wordt ingepland.

- **Aanzetten**: per persoon, standaard **uit** (`agenda_enabled_<Name>`). Uit = geen schakelaar op het Bord en niet meegeteld in de badges.
- **Wat erin staat**: komende afspraken met je naam of Algemeen.
- **Wat er niet in staat**: avondeten, verjaardagen, feestdagen (zowel berekend als opgeslagen als rij, herkend aan titel + datum), eigen gescande werkdiensten (`source = 'foto'`) en afspraken die al voorbij zijn.
- **Afvinken**: per item **Geblokt**, of alles tegelijk via **Alles geblokt ✓**, met ongedaan maken. Opgeslagen in `agenda_done_<Name>` als `{id: signature}`. De signature is type + datums + weekdag + tijd. Verandert die later, dan komt het item terug met het label "gewijzigd".

## Roosterscan

- **Werkwijze**: Siem maakt per werkdag een screenshot in de rooster-app (de gekozen dag heeft een omlijnd vakje). In de app kiest hij ze allemaal tegelijk (max 12). Ze worden in de browser verkleind tot JPEG van ~60 KB.
- **`/api/ocr`**:
  - leest elke screenshot apart en tegelijk met Claude Opus 5.5;
  - neemt alleen de blokken onder de naam van de gekozen persoon (bijv. "Siem van Doorn" tussen collega's);
  - haalt de datum uit het omlijnde vakje plus maand en jaar bovenaan, en negeert het blauwe "vandaag"-rondje en pauzes.
- **Resultaten**: samengevoegd, zonder dubbele, op datum gesorteerd en aan te passen voordat je toevoegt. Diensten die al in de planner staan, worden uitgevinkt ("staat er al"). Per screenshot zie je een waarschuwing als de persoon er niet op staat.
- **Opslaan**: als "Naam werken" met "Tot HH:MM" in de notitie, `source = 'foto'`. "Vrij" wordt "Naam vrij".

## Herinneringen en digest

- **pg_cron (migratie 010)**: elke 5 minuten een `net.http_post` naar `/api/tick` met `Authorization: Bearer <CRON_SECRET>`. Het secret staat alleen in Vercel en in de cron-job, niet in git.
- **`/api/tick`** draait twee dingen:
  - `runReminders()`: pushmelding aan de personen van het item (bij Algemeen aan iedereen). Ook "1 dag van tevoren" werkt. Er is een inhaalvenster van 10 minuten.
  - `runDigest()`: één keer per dag, zodra `digest_time` voorbij is.
- **Digest-inhoud**: weer, feestdag, verjaardagen, afspraken, avondeten. Persoonlijke begroetingen: Merel = "schoonheid", Mare = "scheetje", Siem = "kakkie".
- **Vangnetten**: twee Vercel crons (05:00 en 06:00 UTC) en een trigger bij het openen van de app. Dankzij `claim_digest` gaat er nooit iets dubbel.
- **Op zondag** maakt de digest ook een backup.
- **Push-TTL**: 6 uur voor de digest, 1 uur voor herinneringen.

**Controleren in de Supabase SQL Editor:**
```sql
select created, status_code, left(content::text, 200) from net._http_response order by created desc limit 5;
select start_time, status, return_message from cron.job_run_details order by start_time desc limit 5;
```

## Andere functies

- **Feestdagen**: `src/holidays.js` berekent ze (Pasen-algoritme, Koningsdag op 26 april als 27 april een zondag is). Ze worden getoond als alleen-lezen items met id `feestdag-YYYY-MM-DD`. Staat er al een rij met dezelfde titel en datum in de database (migratie 007, t/m 2028), dan wordt de berekende versie niet getoond.
- **Overlapwaarschuwing**: items met een tijd die binnen 60 minuten van elkaar vallen, krijgen een ⚠. Bij het opslaan vraagt de app om bevestiging; bij wekelijkse items kijkt hij 8 weken vooruit. Avondeten en feestdagen tellen niet mee. Er is géén "wie brengt wie"-melding, want de kinderen (13 en 15) fietsen zelf.
- **Offline**:
  - De service worker gebruikt network-first voor pagina's en cache-first voor `/assets`. Hij wordt alleen in productie geregistreerd.
  - De data staat in `localStorage` (`wp-cache-entries/groceries`) en wordt bij offline getoond met een balk.
  - Schrijven geeft offline een nette foutmelding.
- **Ongedaan maken na verwijderen**: zet de rij terug met het originele `id` en `created_at`, en `silent: true`, zodat er geen "Nieuw op het bord"-push uitgaat.

## Environment variables (op Vercel)

- `VITE_SUPABASE_URL`: Supabase project-URL
- `VITE_SUPABASE_ANON_KEY`: Supabase anon/public key (door RLS mag die zonder login niets)
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase service role (alleen server-side)
- `APP_PASSWORD`: gedeeld wachtwoord, gelijk aan het wachtwoord van het gezinsaccount in Supabase Auth
- `VITE_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`: keys voor web push
- `ANTHROPIC_API_KEY`: voor `/api/parse` en `/api/ocr`. Staat alleen op Vercel, niet lokaal, dus de AI is lokaal niet te testen.
- `CRON_SECRET`: **verplicht**. Precies dezelfde waarde als in de pg_cron-job (64 hex-tekens). Gevoelig: Vercel toont hem na het opslaan niet meer. Een 401 van `/api/tick` geeft `secretLength`/`tokenLength` terug om verschillen op te sporen.
- `CALENDAR_TOKEN`: willekeurige code van 64 tekens voor de agenda-feed

## Recente beslissingen en geleerde lessen

### November 2026 — ontwerp en gebruik
- Het oude ontwerp oogde te "standaard AI" (beige, teal). Gekozen is de kleurblokken-stijl, met een Vandaag-tab als start op mobiel.
- Eén app-kleur voor iedereen; per-persoon-thema's zijn bewust weggehaald.
- Het thema volgt niet de telefoon. De iPhone van de gebruiker staat in donkere modus, en dat maakte de app ongevraagd donker.
- Vegen-om-te-verwijderen is weggehaald (botste met week-vegen); verwijderen gaat via het detailpaneel.
- De iPhone ververst het beginschermicoon nooit vanzelf: na een nieuw icoon moet je de app verwijderen en opnieuw "Zet op beginscherm" doen.
- De werkagenda-lijst is opt-in, zodat anderen geen extra badge krijgen.
- Een `MutationObserver` die zelf het `hidden`-attribuut aanpast, gaf een oneindige lus (de pagina liep vast). Observeer alleen de specifieke panelen en schrijf alleen bij een echte wijziging.
- `closeInlineDetail()` verwijdert alle `.sheet-backdrop`-elementen. De achtergrond van de formulieren heeft daarom een eigen klasse (`.form-backdrop`).

### November 2026 — review, beveiliging en uitbreidingen
- Supabase Auth met één gedeeld account gekozen in plaats van per persoon: het blijft simpel en realtime blijft werken.
- Geheime waarden nooit in git of chat. Voor het instellen kreeg de gebruiker een tijdelijk bestand, dat daarna is verwijderd.
- Plakfouten in Vercel kwamen echt voor (er stond een commando of extra tekens in `CRON_SECRET`). De code negeert nu spaties, en de 401-melding laat de lengtes zien.
- Het oude per-gebruiker-formaat van `digest_last_sent` (object) wordt nog geaccepteerd en wordt vanzelf een datumstring.
- "Vandaag" in `/api/parse` en `/api/ocr` volgt de tijd in Amsterdam, niet UTC.

### iOS date inputs (oktober 2026)
- iOS Safari negeert `width: 100%` op `input[type="date"]`, waardoor het veld te breed wordt.
- **Oplossing**: `appearance: none; -webkit-appearance: none;` + een eigen SVG-kalendericoon + een expliciete `min-height: 42px`.

### Digest (oktober–november 2026)
- Timing per gebruiker was niet betrouwbaar met alleen Vercel Hobby crons. Daarom is het één tijdstip voor het hele gezin geworden, nu via pg_cron vrij te kiezen.

## Openstaande wensen

- Eindtijdveld in het formulier (eerst de kolom `end_time` toevoegen) en die gebruiken in de ICS-feed (nu altijd 1 uur)
- Locatie wordt per apparaat in `localStorage` gecachet; wie hem wijzigt, ziet dat alleen op het eigen apparaat
- ICS-feed: `DTSTAMP` ontbreekt, en boven de 800 items vallen de nieuwste weg
- Het item "Nieuwe feestdagen inladen" (1-1-2029) kan weg; feestdagen worden nu berekend. Het verschijnt nu ook in ieders werkagenda-lijst.
- `/api/parse` omzetten naar de officiële SDK (zoals `/api/ocr`)
- De roosterscan is nog niet met echte screenshots getest op productie
- Weekmenu gekoppeld aan boodschappen; klusjes voor de kinderen

## Conventies

- Geen framework, geen build-time templating: alles vanilla JS met de `$('id')` helper
- State object `state` bevat `entries`, `groceries`, `currentUser`, `addType`, `weekOffset`, `filterWho`, `flashId`, etc.
- Weergaven wisselen via `showView(view)`; kleuren per persoon via `personClass(name)` / `entryColor(entry)`
- DB-schrijfacties via de wrapper `dbWrite(action, table, {id, data, ids, silent})`, die een POST doet naar `/api/data`. Acties: `insert`, `update`, `upsert` (alleen settings), `delete`, `update_many`, `delete_many`
- Lezen rechtstreeks via de Supabase client (vereist de gezinssessie), plus realtime subscriptions voor live updates
- Toast-notificaties via `toast(msg)`; ongedaan maken via `undoSnack(msg, onUndo)`
- Modals via `showChoiceModal(title, body, buttons)`, die het id van de gekozen knop teruggeeft
- Verwijderen met ongedaan maken via `deleteOneWithUndo(table, id, rowData, label)`; `rowData` in DB-vorm (snake_case)
- Velden focussen met `focusSoon(id)` pas nadat het element zichtbaar is (iOS-toetsenbord)
- Nieuwe API-routes: wachtwoord altijd via `checkPassword()` uit `api/_lib/auth.js`; nooit de anon key server-side gebruiken
- Nieuwe Claude-aanroepen: officiële SDK, standaardmodel `claude-opus-5-5`
- Nieuwe tabellen: RLS aan, alleen `for select to authenticated` als de client moet lezen
- Commits op een eigen branch, dan fast-forward naar `main` en pushen (Vercel deployt automatisch)
- De hele app is ~1 HTML-bestand + 1 JS-bestand + 1 CSS-bestand. Houd het simpel.
