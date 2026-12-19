# Habit-coach: reflecteren en snel terug op koers bij verslapping

Status: **gebouwd op `feature/habit-coach`** (vanaf `develop`, nog niet in productie; vraagt het plaatsen van de Edge Function `habit-coach` met `GEMINI_API_KEY` en het bijwerken van `send-reminders`, geen SQL-migratie nodig) · 2026-12-17 · bouwt voort op [PLAN.md](PLAN.md) (§2, §4.9), [WONT-DO.md](WONT-DO.md), [DAG-OVERSLAAN.md](DAG-OVERSLAAN.md), [FEEDBACKRONDE-2026-11.md](FEEDBACKRONDE-2026-11.md) en [MELDINGEN-EN-OPSCHONEN.md](MELDINGEN-EN-OPSCHONEN.md) · werkwijze: [WERKWIJZE.md](WERKWIJZE.md)

**Besluiten van Remco (2026-12-17)**

- **Generiek per habit, niet één OMAD-module:** coaching is een opt-in laag op elke habit waarbij je eigen afspraken in gewone taal vastlegt (bijv. *"1 grote maaltijd per dag, tijdstip vrij, geen 2 kleine"*).
- **Bestaande statussen slim benutten (geen 6e status):** *Deze dag niet meetellen* (`skipDays`) en per-taak *Overslaan* (`skipped`) zijn bewuste uitzonderingen (vriendenweekend, kerst, etentje) waar coach én meldingen **nooit** over klagen. *Minimaal* (`minimal`) staat voor geschoven/wankel en telt wél als verslappingssignaal; *Gemist* en *Ga ik niet doen* (`wont`) zijn uitglijders.
- **Ingrijpmoment:** de coach meldt zich bij een duidelijk verslappingspatroon (`≥ 2` zwakke, gemiste of stille dagen in de laatste 7 actieve dagen) óf direct bij *Ga ik niet doen*, en is daarnaast altijd handmatig te openen. Op een bewust overgeslagen dag of pauzedag blijft de coach stil.
- **Dialoog + concreet actieplan, compact bewaard:** ruimte voor een korte, stevige reflectiedialoog (via Gemini) die pusht om zo snel mogelijk weer *on track* te komen en uitmondt in één concreet actieplan. Alleen je afspraken, het actieve actieplan en compacte sessiesamenvattingen worden op het habit-record bewaard en gesynct (geen nieuwe collectie of databasemigratie).
- **Ochtendmelding:** de coach lift mee op de bestaande ochtendmelding zodra `coachDue > 0` (neutraal, zonder habitnaam en altijd `0` op een bewuste skip/pauze).
- **Actieplan dooft rustig uit na 3 dagen:** een open actieplan op Vandaag blijft zichtbaar tot je op *Gelukt* of *Weg* tikt, en dooft na 3 dagen automatisch rustig uit (blijft terug te zien op de detailpagina).
- **Model via `GEMINI_MODEL`-secret:** standaard **`gemini-helium`** op de stabiele Gemini Interactions API (`POST /v1/interactions`, met `store: false` voor privacy) met automatische fallback naar **`gemini-3.5-flash-lite`** bij tijdelijke drukte/timeout, en via het Supabase-secret direct schakelbaar naar bijv. `gemini-4-neon`, `gemini-4-carbon` of `gemini-3.5-flash-lite`.
- **Alle V1-aanbevelingen meegenomen:** brug vanuit *Ga ik niet doen*, terugkoppeling op het vorige actieplan, snelle notitie-hint bij *Minimaal*/*Overslaan*, offline fallback, snelle reactieknoppen op telefoon en alle consistentiescan-punten.
- **Branch:** `feature/habit-coach` vanaf `develop`, zodat `feature/meldingen-per-habit` schoon blijft.

---

## Het probleem

Bij strikte of kwetsbare gewoontes (zoals OMAD: één grote maaltijd per dag) is het starten meestal niet het probleem, maar **sluipend verslappen**: eerst een keer schuiven of een half gelukte dag, daarna nog een keer, en voor je het weet gooi je er met de pet naar. Een los vinklijstje ziet dat kantelpunt te laat — als je het niet doet, vink je niets af en dwaal je stilletjes af.

De bestaande aandachtskaart ([attention.js](../src/domain/attention.js)) en *Ga ik niet doen* ([WONT-DO.md](WONT-DO.md)) leggen vast *dat* iets bleef liggen, maar helpen je niet om op dat moment kort te reflecteren, smoesjes door te prikken en direct een concreet herstelplan voor morgen vast te leggen. Tegelijkertijd mogen bewuste uitzonderingen (een vriendenweekend, kerst) **nooit** als falen voelen of klagende meldingen geven.

- *Telefoon (onderweg, één hand, ochtend of avond):* je tikt je dagstatus in (of opent een rustige coach-melding), voert in 1–2 minuten een korte dialoog en legt met één tik je actieplan voor morgen vast.
- *Desktop (thuis, overzicht, planning):* op de detailpagina van de habit stel je rustig je eigen afspraken in, lees je eerdere samenvattingen terug en stuur je bij na een wankele week.

---

## Wat het doet (V1)

Geen zware rule-engine in code, maar een **twee-laags opzet** op elke habit waar coaching voor aanstaat:

1. **Harde verslappingstriggers lokaal in `src/domain/coach.js`** *(puur, offline, nul AI-kosten)*.
2. **Korte reflectie- en actieplan-dialoog via een Supabase Edge Function (`habit-coach`) met Gemini**, die jouw eigen afspraak en de laatste 14 dagen beoordeelt zonder ooit over bewuste uitzonderingen te klagen.

| Regel | Gedrag |
|---|---|
| **Coaching aanzetten** | Optioneel blok op een habit (formulier en detailpagina): schakelaar **Coach** + veld **Jouw afspraak** (max. 400 tekens, vrije tekst in gewone taal, bijv. *"1 grote maaltijd per dag, tijdstip vrij, geen 2 kleine"*). Zonder schakelaar gedraagt een habit zich exact als nu. |
| **Statusbetekenis voor de coach** | `done` = strak gehaald · `minimal` = wankel/geschoven (telt als zwak signaal) · `missed` / `wont` = uitglijder (telt als zwak signaal) · `skipped`, `skipDays` en `pauses` = **bewuste uitzondering** (telt nooit als zwak signaal). |
| **Wanneer de coach zich meldt (`coachSignal`)** | Open signaal zodra: **(a)** `≥ 2` zwakke dagen (`minimal`, `missed`, `wont`) binnen de laatste 7 *actieve* geplande dagen (pauzes en skips buiten beschouwing), **(b)** `≥ 2` opeenvolgende stille/gemiste geplande dagen, of **(c)** je vandaag of gisteren *Ga ik niet doen* koos voor deze habit. Niet bij `planned`, `archived` of tijdens een proef zonder app (`isOnTrial`). |
| **Bewuste uitzondering = altijd rust** | Is vandaag een overgeslagen dag (`skipDays`), is de habit gepauzeerd, of heb je deze habit vandaag bewust op `skipped` gezet (bijv. vriendenweekend of kerst)? Dan toont de app **geen** proactief coach-signaal en stuurt de server **geen** coach-melding. In de context aan Gemini worden `skipped`/`skipDays` met hun reden expliciet gemarkeerd als *"BEWUSTE UITZONDERING — nooit over klagen of kritiek op geven"*. |
| **Cooldown & snoozen** | Na een afgeronde coach-sessie of nieuw actieplan blijft een signaal stil zolang er geen nieuwe zwakke dag bijkomt (minstens 2 dagen rust). Een signaal kun je ook bewust even wegdrukken (*"Later"*, 2 dagen snooze). Handmatig een gesprek openen op de detailpagina kan altijd. |
| **De dialoog (reflectie → actieplan)** | Gerichte sessie (max. 8 beurten) in een dialoog/blad: Gemini opent direct met één concrete observatie op basis van je afspraak + laatste 14 dagen (incl. check-in notities, `wont`-redenen en een eventueel vorig actieplan) en één scherpe reflectievraag. De toon is eerlijk, direct en aanmoedigend — geen schuldgevoel, wel duidelijk pushen om zo snel mogelijk weer *on track* te komen. |
| **Actieplan vastleggen** | Zodra het gesprek klaar is (of wanneer jij op **Plan vastleggen** tikt), doet Gemini een voorstel voor **één concreet actieplan** (max. 200 tekens, bewerkbaar) + een compacte 1-zins samenvatting (max. 240 tekens). Na bevestigen staat het actieve plan zichtbaar op de habit-detailpagina en als rustige één-regelige herinnering op de kaart op Vandaag (zolang de taak nog open staat). |
| **Bewaren & sync** | Alles staat op `habit.coach`: `{ enabled, rules, activePlan, sessions, snoozedUntil }`. Maximaal de laatste 5 samenvattingen (`sessions`) worden bewaard; oude schuiven weg. Het volledige chattranscript blijft alleen in het geheugen tijdens de sessie. |
| **Meldingen** | [reminder.js](../src/app/reminder.js) stuurt een 9e getal mee in `summary.days[date]`: `coachDue` (aantal gecoachte habits met een open signaal op die dag; altijd `0` op een `skipDay` of wanneer de taak die dag bewust is overgeslagen/gepauzeerd). De ochtendmelding in [send-reminders](../supabase/functions/send-reminders/index.ts) meldt dan neutraal (zonder habitnaam) dat je coach even met je wil checken. |
| **Toegang & kostenbeveiliging** | In V1 alleen zichtbaar en aanroepbaar voor beheerders (`app_is_admin()` / `public.app_admins`, net als Feedback in [main.js](../src/main.js)). De Edge Function `habit-coach` controleert zowel het sessietoken als `app_admins`, gebruikt `GEMINI_API_KEY` als server-secret en begrenst op max. 25 berichten/dag en compacte tokenlimieten. |
| **Offline & zonder account** | Lokale verslappingssignalen, je afspraak en je actieve actieplan werken 100% offline. Voor een live Gemini-dialoog zijn login en verbinding nodig; zonder verbinding toont het blad een rustige melding met de optie om zelf handmatig een actieplan in te vullen. |

### Kerneisen V1
- [x] Pure domeinmodule `src/domain/coach.js` met validatie (`validateCoach` in [habit.js](../src/domain/habit.js)), verslappingsdetectie (`coachSignal`) en context-opbouw over de laatste 14 dagen (`buildCoachContext`) waarin `skipped`/`skipDays`/`pauses` strikt als bewuste uitzonderingen worden gemarkeerd.
- [x] Edge Function `supabase/functions/habit-coach/index.ts` (één bestand zonder imports, net als [calendar-feed](../supabase/functions/calendar-feed/index.ts)), met JWT- + `app_admins`-check, Gemini API-aanroep met gestructureerde JSON-output (`reply`, `quickReplies`, `suggestedPlan`, `summary`), rate-limit en nul server-side opslag/logging van inhoud.
- [x] Instellen van coaching en **Jouw afspraak** op een habit (via [habit-form.js](../src/ui/views/habit-form.js) en de nieuwe Coach-kaart in [habit-detail.js](../src/ui/views/habit-detail.js), achter `canUseCoach()` in V1).
- [x] Coach-dialoogblad (`src/ui/components/coach-sheet.js`) met reflectiegesprek, terugkoppeling op vorig plan, snelle reactieknoppen, bewerkbaar actieplan-voorstel, offline fallback en *Plan vastleggen* / *Gelukt*.
- [x] Rustige integratie op Vandaag ([habit-card.js](../src/ui/components/habit-card.js) en [today.js](../src/ui/views/today.js)): actief actieplan op open kaart (dooft na 3 dagen uit), subtiele *Reflecteer met coach*-knop bij een open signaal, directe brug vanuit *Ga ik niet doen*, en nooit zichtbaar op overgeslagen/gepauzeerde dagen.
- [x] Melding-integratie via `coachDue` in [reminder.js](../src/app/reminder.js) en [send-reminders](../supabase/functions/send-reminders/index.ts) met keiharde garantie dat bewuste skips geen coach-melding geven.
- [x] Bijwerken van [backup.js](../src/app/backup.js) (via `validateHabit`), [DATAMODEL.md](DATAMODEL.md), [PRIVACY.md](PRIVACY.md) en teksten in [nl.js](../src/content/nl.js).

## Wat er is gebouwd en instellen op de server

| Onderdeel | Waar |
|---|---|
| Domeinlogica, validatie, verslappingstriggers, uitzonderingen-regel en 14-daagse context | [coach.js](../src/domain/coach.js), `validateHabit` in [habit.js](../src/domain/habit.js) |
| App-handelingen (instellen, actieplan/samenvattingen tot 5, afronden, snoozen, `coachDueOn`) | [coach.js](../src/app/coach.js), [actions.js](../src/app/actions.js), [day-view.js](../src/app/day-view.js), [habit-detail.js](../src/app/habit-detail.js), [habits-overview.js](../src/app/habits-overview.js), [reminder.js](../src/app/reminder.js) |
| Edge Function + client + ochtendmelding | [habit-coach](../supabase/functions/habit-coach/index.ts), [coach-remote.js](../src/data/coach-remote.js), [send-reminders](../supabase/functions/send-reminders/index.ts) |
| UI (dialoogblad, detailkaart, Vandaag-strook, formulier, *Ga ik niet doen*-brug, weekreview) | [coach-sheet.js](../src/ui/components/coach-sheet.js), [coach-access.js](../src/ui/coach-access.js), [coach.css](../styles/components/coach.css), [habit-form.js](../src/ui/views/habit-form.js), [habit-detail.js](../src/ui/views/habit-detail.js), [habit-card.js](../src/ui/components/habit-card.js), [today.js](../src/ui/views/today.js), [habits.js](../src/ui/views/habits.js), [attention.js](../src/ui/components/attention.js), [period-review.js](../src/ui/components/period-review.js) |
| Tests | [tests/domain/coach.test.js](../tests/domain/coach.test.js), [tests/app/coach.test.js](../tests/app/coach.test.js), [tests/coach/habit-coach.test.js](../tests/coach/habit-coach.test.js), [tests/push/reminders.test.js](../tests/push/reminders.test.js) |

**Instellen in Supabase (eenmalig, geen SQL-migratie nodig):**
1. Maak in Supabase Dashboard → **Edge Functions** een nieuwe functie `habit-coach`, zet **Verify JWT** uit (de functie controleert sessie en `app_is_admin()` zelf), en plak de inhoud van [supabase/functions/habit-coach/index.ts](../supabase/functions/habit-coach/index.ts).
2. Voeg onder **Edge Functions → Secrets** toe:
   - `GEMINI_API_KEY`: jouw API-sleutel uit Google AI Studio (gekoppeld aan je Google AI Pro credits).
   - `GEMINI_MODEL` *(optioneel)*: standaard `gemini-helium` (met automatische fallback naar `gemini-3.5-flash-lite` bij 5xx/timeout); schakelbaar naar bijv. `gemini-4-neon`, `gemini-4-carbon` of `gemini-3.5-flash-lite` zonder codewijziging.
3. Werk de bestaande Edge Function `send-reminders` bij met [supabase/functions/send-reminders/index.ts](../supabase/functions/send-reminders/index.ts) zodat het 9e getal (`coachDue`) in de ochtendmelding wordt meegenomen.

---

## Ideeën van de analist ("wat past hier logisch bij?")

### Consistentiescan: waar komt hetzelfde patroon terug?
- [ ] **Vandaag ([habit-card.js](../src/ui/components/habit-card.js), [today.js](../src/ui/views/today.js)) en de widget:** op de kaart van Vandaag sluit een compacte coach-strip aan op hetzelfde patroon als `growthStrip` (Uitbouwen) en `habit-card__recovery` (herstelmoment): het actieve actieplan of de knop *Reflecteer met coach* staat alleen onder de kaart als het relevant is, nooit als alarm. In het `⋯`-menu van een gecoachte habit staat ook een snelle knop **Coach openen** (en bij *Minimaal* een hint dat een korte notitie je coach helpt). De Android-widget blijft ongewijzigd en toont alleen de takenlijst.
- [ ] **Habits: lijst, formulier en detailpagina ([habits.js](../src/ui/views/habits.js), [habit-form.js](../src/ui/views/habit-form.js), [habit-detail.js](../src/ui/views/habit-detail.js)):** op de detailpagina komt een eigen `coachCard` direct bij `growthCard` (zelfde kaartstijl), met je afspraak, het actieve actieplan (met knop *Gelukt* / *Aanpassen*), de laatste 5 sessiesamenvattingen en *Start gesprek*. In het formulier staat coaching als compact inklapbaar/optioneel blok bij *Cue / Waarom / Minimale versie*. In de Habits-lijst volstaat een rustig label in de metaregel ("Coach") zonder extra rij.
- [ ] **"Ga ik niet doen" ([WONT-DO.md](WONT-DO.md)) en "Deze dag niet meetellen" ([DAG-OVERSLAAN.md](DAG-OVERSLAAN.md)):** in `WONT-DO.md` staat al een open punt dat een ingevuld plan nu nog niet terugkomt op de habit. Bij een gecoachte habit kan een reden + plan uit *Ga ik niet doen* direct als startcontext mee naar de coach (met een knop *"Sparren met coach"* na opslaan). En bij *Deze dag niet meetellen* (bijv. vriendenweekend of kerst) ziet de coach de opgegeven reden (*Van huis weg*, *Bijzondere dag*) zodat hij snapt waarom er een gat zit en er niet over klaagt.
- [ ] **Voortgang & weekreview ([stats.js](../src/ui/views/stats.js), [period-review.js](../src/ui/components/period-review.js)):** in de weekterugblik staan nu de aandachtskaarten van gemiste/stille taken. Bij een gecoachte habit past naast *Wat hield je tegen?* direct de knop **Bespreek met coach**, en afgeronde actieplannen geven waardevolle houvast bij *"Wat ging goed / wat pas ik aan?"*.
- [ ] **Export/import, sync en meldingen ([backup.js](../src/app/backup.js), [sync.js](../src/data/sync.js), [reminder.js](../src/app/reminder.js)):** omdat `coach` op het habit-record staat, lopen IndexedDB, Supabase-sync (`public.records`) en JSON-back-up automatisch mee zodra `validateHabit` het veld toelaat. Oude back-ups en oudere app-versies zonder `coach` blijven foutloos werken.
- [ ] **Instellingen, "Zo werkt het" en privacy ([settings.js](../src/ui/views/settings.js), [guide.js](../src/ui/views/guide.js), [PRIVACY.md](PRIVACY.md)):** in het formulier (bij het aanzetten van coaching) een duidelijke één-regelige privacy-uitleg over Google Gemini; [PRIVACY.md](PRIVACY.md) krijgt een sectie **"Alleen als je de habit-coach gebruikt"** (inclusief Google Gemini in de verwerkerstabel).

### Direct meenemen (V1)
- [ ] **Directe brug vanuit *"Ga ik niet doen"*:** zodra je op een gecoachte habit *Ga ik niet doen* opslaat, biedt de bevestiging/toast (of het kaartblok) één knop **"Maak direct een herstelplan met coach"** — precies het moment waarop je anders geneigd bent er met de pet naar te gooien.
- [ ] **Terugkoppeling op het vorige actieplan:** bij het starten van een nieuwe coach-sessie (of na 2–3 dagen met een open plan) vraagt de coach of kaart kort: *"Werkte je vorige plan?"* — zodat plannen niet verdwijnen maar echt bijdragen aan het patroonherkenningsgeheugen.
- [ ] **Snelle notitie bij *Minimaal* en *Overslaan* op gecoachte habits:** één subtiele placeholder-hint in het notitieveld van `⋯` (bijv. *"Bijv. grote lunch genomen"* of *"Vriendenweekend"*), zodat je in 3 woorden context meegeeft zonder extra formulierstappen.
- [ ] **Offline fallback in het coach-blad:** als je geen verbinding hebt, kun je in hetzelfde blad alsnog met één invoerveld zelf je actieplan vastleggen (zodat het plan-onderdeel op Vandaag altijd blijft werken).
- [ ] **Snelle reactieknoppen op telefoon:** onder het eerste bericht van de coach 2–3 korte tikbare voorzetjes (bijv. *"Ik schoof mijn maaltijd"*, *"Drukke / zware dag"*, *"Ik heb meteen een plan"*) naast het vrije tekstveld — scheelt typen met één hand.

### Later (V2)
- [ ] **Koppelen met per-habit meldingen:** zodra `feature/meldingen-per-habit` in `develop` zit, een optionele eigen coach-check-in tijd (bijv. 's avonds alleen als de habit nog openstaat en niet is geskipt).
- [ ] **Coach-stijl per habit kiezen:** bijv. *Rustig*, *Direct* (standaard) of *Extra streng* — eerst één goed geteste directe stijl in V1.
- [ ] **Vooruit plannen van een losse uitzondering voor één habit:** nu kun je *Deze dag niet meetellen* al 31 dagen vooruit plannen voor álle habits tegelijk, en per-taak *Overslaan* tot `PLAN_AHEAD_DAYS` (7 dagen) vooruit. Later eventueel ook voor één habit verder vooruit (bijv. een gepland kerstdiner over 3 weken).
- [ ] **Openstellen voor andere gebruikers (opt-in + weekquotum):** wanneer V1 zich voor jou bewezen heeft, de toegang verbreden van `app_admins` naar een aparte allowlist of een klein gratis weekquotum per gebruiker (met teller-tabel op de server).
- [ ] **Spraak-invoer in de coach-dialoog:** dicteren in het invoerveld voor snelle reflectie op telefoon (nu al deels gedekt door het eigen toetsenbord van Android).

### Bewust buiten scope
- **Geen code-rule-engine met eigen IF/THEN-bouwblokken:** te complex en fragiel; vrije afspraaktekst + vaste lokale verslappingstriggers + Gemini zijn flexibeler én veel eenvoudiger te onderhouden.
- **Geen calorie-, voedings- of gewichtstracker:** past niet bij de eenvoud van OMAD en zou Habit Builder in een andere app veranderen.
- **Geen 6e check-in status:** bestaande statussen (`done`, `minimal`, `skipped`, `wont`, `skipDays`) dekken bewuste uitzonderingen vs. sjoemelen volledig en houden alle statistieken, heatmaps en oudere app-versies heel.
- **Geen volledige chatgeschiedenis in IndexedDB/Supabase:** houdt records ruim onder de 20 kB-limiet, voorkomt een nieuwe collectie/migratie en beperkt opslag van gevoelige vrije tekst.
- **Geen Gemini API-key in de browser of repo:** sleutels staan uitsluitend in Supabase Edge Function Secrets.
- **Geen nagging of klagen over bewuste uitzonderingen:** op een overgeslagen dag of pauzedag blijft de coach volledig stil.

---

## Impact

| Onderdeel | Wat verandert er |
|---|---|
| **Schermen** | Nieuw dialoogblad `coach-sheet.js` (op telefoon bruikbaar met virtueel toetsenbord zonder dat knoppen of tekstveld buiten beeld vallen, op desktop compacte modaal met Enter-versturen en Escape-sluiten), nieuwe `coachCard` op [habit-detail.js](../src/ui/views/habit-detail.js), optioneel blok in [habit-form.js](../src/ui/views/habit-form.js) en een subtiele strip op [habit-card.js](../src/ui/components/habit-card.js). Volgt beide thema's via `styles/tokens.css`, tikvlakken `≥ 44×44 px`, geen zijwaarts scrollen op 320 px met 200% tekst, teksten in [nl.js](../src/content/nl.js), bestaande iconen uit `icons/set.svg`. |
| **Rust** | Voor habits zonder coaching verandert er **niets** op Vandaag. Voor een gecoachte habit verschijnt hooguit één rustige regel (het actieve actieplan of *Reflecteer met coach* bij verslapping) — nooit rood alarm, nooit op een bewust overgeslagen dag of pauzedag. |
| **Gegevens** | Nieuw optioneel veld `coach` op het habit-record (`{ enabled, rules, activePlan, sessions, snoozedUntil }`). Validatie via `validateCoach` in `src/domain/coach.js` (aangeroepen door `validateHabit` in [habit.js](../src/domain/habit.js)). Export/import in [backup.js](../src/app/backup.js) en sync via `public.records` werken vanzelf mee. Oude records zonder `coach` gelden als coaching uit. [DATAMODEL.md](DATAMODEL.md) bijwerken. |
| **Privacy** | **Bewuste afwijking van "gegevens verlaten Supabase niet":** alleen wanneer de gebruiker actief een coach-gesprek opent op een gecoachte habit, stuurt de Edge Function `habit-coach` de habitnaam, de eigen afspraaktekst, de geanonimiseerde/compacte check-in-statussen + notities van de laatste 14 dagen, eerdere sessiesamenvattingen en de berichten van dat gesprek naar **Google Gemini API**. De Edge Function bewaart en logt deze inhoud niet (zelfde principe als [calendar-feed](../supabase/functions/calendar-feed/index.ts)). [PRIVACY.md](PRIVACY.md) wordt uitgebreid met Google Gemini en de nieuwe sectie. Vrienden zien hier **niets** van. |
| **Server** | **Geen SQL-migratie nodig in V1:** opslag loopt via `public.records` (`habits`), toegangscontrole hergebruikt de bestaande tabel `public.app_admins` (`0006_dev_usage.sql` / `app_is_admin()`). Wel: **(1)** nieuwe Edge Function `supabase/functions/habit-coach/index.ts` (met secret `GEMINI_API_KEY` en optioneel `GEMINI_MODEL`, handmatig geplakt in het Supabase-dashboard), en **(2)** kleine achterwaarts compatibele uitbreiding van `summary.days[date]` (9e optionele getal `coachDue`, ± 14 bytes extra binnen de 4000-byte limiet) en tekstkeuze in [send-reminders](../supabase/functions/send-reminders/index.ts). Oude app-versies zonder het 9e getal blijven exact als voorheen werken. |
| **Android** | Geen nieuwe plugin en geen nieuwe APK nodig: het coach-blad is gewone web-UI en de melding loopt via het bestaande FCM-kanaal in `send-reminders`. De widget voor Vandaag blijft ongewijzigd. |
| **Release** | Gebouwd op `feature/habit-coach` vanaf `develop`. Geen versieverhoging, APK of `RELEASES.md`-regel tenzij Remco dat als release aanmerkt. Let op: bij later samenvoegen met `feature/meldingen-per-habit` in `develop` komen de wijzigingen in `reminder.js` en `send-reminders/index.ts` netjes samen. |

---

## Acceptatiecriteria en tests

1. **Geen regressie zonder coaching:** een habit zonder `coach` (en een oude back-up of oudere app-versie) gedraagt zich exact zoals nu; voor niet-beheerders is de coach-UI in V1 verborgen en weigert de Edge Function met `403`.
2. **Bewuste uitzonderingen worden heilig gerespecteerd:**
   - Dagen met `skipDays` (bijv. vriendenweekend, kerst), habit-`pauses` en per-taak `skipped` tellen **nooit** als zwakke dag in `coachSignal`.
   - Op een dag die zelf `skipDay`, `paused` of `skipped` is, is `coachSignal` leeg en `coachDue` voor die habit `0` (dus geen klagende melding en geen coach-banner).
   - `buildCoachContext` markeert bewuste uitzonderingen expliciet met hun reden zodat Gemini er niet over klaagt.
3. **Verslappingsdetectie werkt scherp:**
   - `≥ 2` zwakke dagen (`minimal`, `missed`, `wont`) binnen 7 actieve geplande dagen levert `slipping` op; `≥ 2` opeenvolgende stille dagen levert `silent` op; *Ga ik niet doen* vandaag of gisteren levert direct `wont` op.
   - Na het vastleggen van een actieplan of snoozen blijft het signaal stil tot de cooldown voorbij is of er een nieuwe zwakke dag optreedt.
4. **Dialoog & actieplan end-to-end:**
   - Een gesprek via `habit-coach` (met gemockte Gemini-response in tests) retourneert een leesbaar antwoord en kan een bewerkbaar actieplan + compacte samenvatting opslaan op `habit.coach`.
   - Hooguit 5 samenvattingen blijven bewaard (oudste valt af); validatie bewaakt alle lengtelimieten (ruim onder 20 kB).
   - Zonder internet of bij een API-fout crasht niets en kan de gebruiker handmatig een actieplan invoeren.
5. **Veiligheid & privacy:**
   - `habit-coach` weigert zonder geldig sessietoken (`401`), weigert niet-admins (`403`), begrenst invoergrootte en daglimiet (`429`), en lekt geen `GEMINI_API_KEY` of gebruikersinhoud in logs of foutmeldingen.
   - Bestaande guardrail-tests ("geen `innerHTML`", "geen secrets in repo", `tests/legal.test.js`, `tests/docs-links.test.js`) blijven groen.
6. **Telefoon, desktop & toegankelijkheid:**
   - Geen horizontale overflow op 390 px, 320 px en 320 px met 200% tekst; tikvlakken `≥ 44×44 px`; dialoog heeft focusbeheer, Escape-sluiten en toegankelijke namen; beide thema's kloppen op contrast.
   - `tools/layout-check.mjs` krijgt controles voor het formulierblok, de Coach-kaart op de detailpagina en het coach-dialoogblad (alleen draaien op verzoek van Remco).
7. **Geautomatiseerde tests:**
   - `tests/domain/coach.test.js` (validatie, verslappingstriggers, uitzonderingen/skipDays/pauzes, cooldown, context-opbouw).
   - `tests/app/coach.test.js` (actieplan opslaan/afvinken, sessie-cap op 5, integratie met `backup.js`, `day-view.js` en `reminder.js`).
   - `tests/coach/edge-function.test.js` (auth, admin-check, Gemini-request/response parsing, rate-limit, foutafhandeling zonder lekken).
   - Uitbreiding op `tests/push/reminders.test.js` (`coachDue` bij verslapping vs. stil op een bewuste skip).

---

## Open beslispunten (allemaal besloten op 2026-12-17)

1. **Coach-melding:** meeliften op de bestaande **ochtendmelding** zodra `coachDue > 0`.
2. **Vervaltermijn actieplan op Vandaag:** automatisch rustig uitdoven na **3 dagen** (blijft op de detailpagina in te zien/af te vinken).
3. **Gemini-model:** standaard `gemini-helium` (via de moderne `v1/interactions`-API met `store: false`, met automatische fallback naar `gemini-3.5-flash-lite`), vrij aanpasbaar via Edge Function Secret `GEMINI_MODEL` (bijv. `gemini-4-neon` of `gemini-3.5-flash-lite` met Google AI Pro credits).
4. **Alle aanbevolen V1-items en consistentiescan-punten** zijn aangevinkt en worden in V1 meegebouwd.
