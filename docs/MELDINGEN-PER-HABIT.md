# Meldingen per habit: je eigen melding, op je eigen moment

Status: **gebouwd op `feature/meldingen-per-habit`** (nog niet in `develop`; vraagt migratie 0013 en de nieuwe Edge Function bij een release) · 2026-12-10 · bouwt voort op [MELDINGEN-EN-OPSCHONEN.md](MELDINGEN-EN-OPSCHONEN.md) (de avond- en reviewmeldingen, 16 november) en [M7-SETUP.md](M7-SETUP.md) (de ochtendherinnering) · werkwijze: [WERKWIJZE.md](WERKWIJZE.md)

**Besluiten van Remco (2026-12-10)**

- Het moet ook op **desktop** werken, dus de melding loopt via de **server** (Web Push in de browser, FCM in de Android-app). Lokale meldingen alleen in de app vallen af.
- **Meldingen aanzetten is overal meldingen aanzetten.** Er komt geen aparte schakelaar "per taak" per apparaat: een apparaat waar de meldingen aanstaan krijgt ook de meldingen van je habits.
- **Geen keuze om de naam te verbergen.**
- **Je schrijft de tekst van de melding zelf**, en een melding hoeft niet op de dag van de taak te komen. Voorbeeld: koken staat op woensdag, en op dinsdag komt "Moet je nog vlees uit de vriezer halen voor morgen koken?"
- **Ook een flexibele taak kan een melding de dag ervoor hebben**, maar alleen als hij is ingepland: zonder dag weet de app niet wanneer je de melding nodig hebt. Plan je begin van de week "Wassen" in op woensdag, dan komt "dag ervoor, 18:00" op dinsdag om 18:00. Verschuif je de taak naar donderdag, dan schuift de melding mee naar woensdag 18:00. (Mijn lezing van "18u voor de taak": een taak heeft geen kloktijd, alleen een dagdeel, dus het is 18:00 op de gekozen dag ervoor. Bedoelde je 18 uur voor een bepaald moment, zeg het dan.)

## Het probleem

Er is één ochtendherinnering voor de hele lijst ("Vandaag staan er 6 taken op je lijst"), plus de avondmelding en de reviewmeldingen op vaste tijden. Een taak hoort soms bij een eigen moment, of heeft een voorbereiding die een dag eerder moet: de pil vlak voor het slapen, vlees uit de vriezer voor morgen, de week inplannen op zondagavond. Een algemene melding helpt daar niet bij, en je wilt er niet voor elke taak een.

- *Telefoon:* je zit niet in de app; de melding op het juiste moment, met jouw eigen woorden, is het hele punt.
- *Desktop:* de browser staat open op de achtergrond; dezelfde melding, zonder dat je de telefoon erbij hoeft te pakken.

## Wat het doet (V1)

Een habit kan **één of meer meldingen** hebben (hooguit 3). Elke melding heeft:

| Onderdeel | Wat |
|---|---|
| **Wanneer** | Een tijdstip (`HH:MM`, niet vóór het begin van je dag, zoals bij de ochtendherinnering) en **hoeveel dagen vóór de taak**: op de dag zelf, 1 dag ervoor, tot en met 7 dagen ervoor |
| **Tekst** | Je eigen tekst, hooguit 120 tekens. Leeg laten geeft een standaardtekst ("Het is tijd.") |
| **Titel** | De naam van de habit (vast), zodat je ziet bij welke taak het hoort |

Het voorbeeld: koken, woensdag, avond. Melding 1: *dinsdag 18:00, 1 dag ervoor*: "Moet je nog vlees uit de vriezer halen voor morgen koken?" Melding 2: *woensdag 17:30, op de dag zelf*: "Tijd om te koken."

| Regel | Gedrag |
|---|---|
| Aan de taak, niet aan de dag | De melding hoort bij een **dag waarop de taak aan de beurt is**, plus het aantal dagen ervoor. Dinsdag komt de voorbereiding dus alleen als de taak woensdag echt gepland staat. Een taak met vaste weekdagen: op die dagen. Een dag van de maand: op die dag. Een flexibele taak (N× per week of maand): alleen voor een dag waarop je hem hebt **ingepland** (Plan je week, "neem mee in vandaag"), ook voor een melding dagen ervoor. Een flexibele taak die nergens is ingepland krijgt geen melding; het formulier zegt dat bij die melding ("Komt zodra je de taak inplant") |
| Ingepland na het moment | Plan je de taak pas in als het moment van de melding al voorbij is (woensdag inplannen op dinsdag 20:00, terwijl de melding "dag ervoor, 18:00" is), dan komt er **geen** melding achteraf (de app laat een moment dat vandaag al langer dan 5 minuten voorbij is weg, zodat een melding die net aan de beurt is nog wel komt). Het formulier zegt dat bij een flexibele taak, zodat het geen verrassing is |
| Niet voor wat niet doorgaat | Geen melding als de taak op de dag zelf is overgeslagen of opgegeven, die dag een overgeslagen dag is, de habit gepauzeerd is of buiten zijn looptijd valt |
| Niet voor wat al af is | Een melding op de dag zelf komt niet als de taak al is afgevinkt (ook minimaal of gedeeltelijk; bij een teller: het doel gehaald). Een melding een dag of meer ervoor komt wel gewoon: ze gaat over wat nog moet gebeuren |
| Rustig | Geen melding voor een **doorgeschoven** kaart ("Van gisteren"): wat je miste mag in je eigen tempo ([DOORSCHUIVEN.md](DOORSCHUIVEN.md)). Eén melding per melding per dag, geen herhaling en geen "je hebt het nog niet gedaan" |
| Niet te laat | Komt het moment te laat (de cron lag stil, het toestel was uit), dan vervalt de melding na een half uur in plaats van uren later binnen te komen |
| Meldingen aan = overal | Staan de meldingen op een apparaat aan (de bestaande kaart in Instellingen), dan krijgt dat apparaat ook de meldingen van je habits. Zet je er een op een habit terwijl de meldingen nergens aanstaan, dan zegt het formulier dat in één zin, met een knop "Meldingen aanzetten" |
| De app weet wat open staat | De app stuurt de lijst opnieuw na elke wijziging (zoals nu al voor "nog open" in de avondmelding). Vink je een taak af terwijl je offline bent, dan kan de melding nog komen; dat is een bekende beperking |

- [ ] Veld `reminders` op de habit (een lijst van `{ time, daysBefore, text }`), met validatie in `validateHabit` en tests
- [ ] Het formulier (een blok "Meldingen" met een of meer meldingen), de detailpagina en de Habits-regel tonen ze
- [ ] De app berekent per apparaat welke meldingen er de komende drie dagen aan de beurt zijn en stuurt die mee, naast de bestaande samenvatting
- [ ] De Edge Function stuurt de melding op het moment, claimt per melding en dag dat hij is gemeld, en een tik opent Vandaag
- [ ] Meldingenkaart, privacytekst, `PRIVACY.md`, `DATAMODEL.md` en "Zo werkt het" bijgewerkt

## Wat er is gebouwd

| Onderdeel | Waar |
|---|---|
| Het veld `reminders` (tijd, dagen ervoor, tekst; hooguit 3, tekst hooguit 120 tekens, 0 tot en met 7 dagen ervoor) en de validatie | [habit-reminders.js](../src/domain/habit-reminders.js), `validateHabit` in [habit.js](../src/domain/habit.js), `applyHabitForm` in [actions.js](../src/app/actions.js) |
| Wat er de komende drie dagen aan de beurt is (`buildHabitReminders`): vaste dag, dag van de maand en ingeplande flexibele taken; niet bij afvinken, overslaan, opgeven, pauze, een overgeslagen dag, een voltooide periode of een doorgeschoven kaart | [reminder.js](../src/app/reminder.js) |
| De lijst naar de server (`habit_reminders`), alleen als er meldingen zijn of waren | [reminders.js](../src/ui/reminders.js), [push-remote.js](../src/data/push-remote.js) |
| Versturen: `dueHabitReminders`, `composeHabitMessage`, `deliverHabitReminders`, een claim per melding en dag, opruimen van oude claims, een vangnet als de kolom nog ontbreekt | [send-reminders](../supabase/functions/send-reminders/index.ts), [0013_habit_reminders.sql](../supabase/migrations/0013_habit_reminders.sql) |
| Het blok "Meldingen" in het formulier met de snelkeuzeknoppen ("Dag ervoor, 18:00" met een voorbeeldtekst, "Op de dag zelf" op een tijd die bij het dagdeel past), "Stuur mij een voorbeeld" en "Meldingen aanzetten" | [habit-reminders-field.js](../src/ui/components/habit-reminders-field.js), [habit-form.js](../src/ui/views/habit-form.js) |
| De detailpagina ("Meldingen") en de Habits-lijst ("2 meldingen") | [habit-detail.js](../src/ui/views/habit-detail.js), [habits.js](../src/ui/views/habits.js) |

**Uitrol, in deze volgorde** (zie [WERKWIJZE.md](WERKWIJZE.md)): eerst migratie 0013 uitvoeren, dan de nieuwe Edge Function plakken, dan de app uitrollen. De Edge Function en de app vangen een ontbrekende kolom op (de ochtend- en extra meldingen blijven werken), maar meldingen van habits komen pas als alle drie er staan. Geen versieverhoging: Remco beslist wanneer dit een release wordt.

**Tests:** `tests/domain/habit-reminders.test.js`, `tests/app/habit-reminders.test.js`, de nieuwe tests onderaan `tests/push/reminders.test.js` en `tests/server/habit-reminders.test.js` (echte Postgres). In `tools/layout-check.mjs` staat het onderdeel `reminderChecks` (`LAYOUT_ONLY=reminders`).

**Bekende beperkingen:** een taak die je offline afvinkt kan nog een melding krijgen tot de lijst weer is bijgewerkt; de app moet minstens eens in de drie dagen openen voor nieuwe meldingen; een melding komt binnen ongeveer 5 minuten na het gekozen moment.

## Ideeën van de analist ("wat past hier logisch bij?")

### Consistentiescan: waar komt hetzelfde terug?
- [ ] **Habit-formulier en detailpagina** (`habit-form.js`, `habit-detail.js`): een blok "Meldingen" bij Dagdeel en Cue, want een melding hoort bij "wanneer". Op de detailpagina een regel per melding ("Dinsdag 18:00: Moet je nog vlees…").
- [ ] **Habits-lijst:** een klein belletje in de statusregel bij een taak met melding, geen extra rij.
- [ ] **Vandaag:** niets nieuws op de kaart. Geen belletje, geen extra druk.
- [ ] **Plan je week en "Verdeel voor mij":** een flexibele taak krijgt pas een melding voor een dag dat je hem inplant; een stille hint in het blad is genoeg. Verschuif je hem naar een andere dag, dan verschuift de melding mee.
- [ ] **Export/import:** het veld zit in het habit-record, dus in de back-up (`backup.js` valideert via `validateHabit`). Een oude back-up zonder het veld moet gewoon werken.
- [ ] **Meldingenkaart, onboarding, "Zo werkt het", de privacyverklaring:** uitleg en de bijgewerkte tekst.
- [ ] **Widget en vrienden:** geen wijziging; de widget toont alleen de lijst, en vrienden zien nooit een melding of tekst.

### Direct meenemen (V1)
- [ ] **De testknop** in de meldingenkaart stuurt ook een voorbeeld van een taakmelding, zodat je ziet hoe hij op het vergrendelscherm staat.
- [ ] **Voorbeeldtekst en snelkeuze** in het formulier: "Dag ervoor, 18:00" en "Op de dag zelf" als knoppen, zodat een melding in twee tikken staat. De tekst mag je daarna aanpassen.
- [ ] **"Meldingen aanzetten" rechtstreeks in het formulier** (de toestemming vraagt een tik van jou), in plaats van een omweg via Instellingen.

### Later (V2)
- [ ] **Afvinken vanuit de melding** (een actieknop "Gedaan"): vraagt een service-workerafhandeling en een native actie in de Android-app.
- [ ] **Uitstellen** ("over een uur") vanuit de melding.
- [ ] **Invulplaatsen in de tekst**, zoals `{naam}` of `{cue}`.
- [ ] **Een tijd per dagdeel** voor een taak met meerdere dagdelen, en meerdere momenten voor een teller (water).
- [ ] **Voorgestelde meldingen uit een sjabloon.**
- [ ] **Stille uren** per apparaat.

### Bewust buiten scope
- Herhaalmeldingen of nagging: past niet bij de toon van de app.
- Meldingen voor losse afspraken en agenda-afspraken: eigen onderwerp.
- Meldingen op iOS: bewust later (D7 in [PLAN.md](PLAN.md)).
- Een melding op de minuut: de cron draait elke 5 minuten, dus de melding komt binnen ongeveer 5 minuten na het gekozen moment.
- Een naam verbergen in de melding (besluit van Remco).

## Impact

| Onderdeel | Wat verandert er |
|---|---|
| **Schermen** | Een blok "Meldingen" in het formulier: per melding een tijd, "hoeveel dagen ervoor" en een tekstveld, met "Melding toevoegen" tot drie. Tikvlakken van minstens 44 px, bruikbaar op 320 px breed met grote tekst, toetsenbord en toegankelijke namen. Het native `type="time"`-veld werkt op telefoon en desktop, maar moet in de browsertest worden bekeken. Teksten in `src/content/nl.js`, geen nieuwe iconen nodig. |
| **Rust** | Vandaag krijgt er niets bij. De melding komt alleen voor wat aan de beurt is en niet voor wat je miste. |
| **Gegevens** | Nieuw veld `reminders` in het habit-record (geen nieuwe lijst): synct vanzelf, valt in export/import, `DATAMODEL.md` en de test op `validateHabit`. Habits zonder het veld blijven zoals ze waren. De tekst is vrije tekst van jou, net als cue en "waarom". |
| **Privacy** | De naam van een habit en nu ook de tekst van je melding staan op de server en op je vergrendelscherm. De habitnaam staat al op de server (in de gesynchroniseerde records, zie `PRIVACY.md`); nieuw is dat hij en je tekst ook in de aparte kolom voor de meldingen komen, en dat **Google** ze in de Android-app kan lezen, want een FCM-bericht is niet versleuteld voor Google (Web Push in de browser wel). De zin "De namen van je gewoontes blijven op je telefoon" in `nl.js` en de beschrijving in `PRIVACY.md` kloppen daarna niet meer en moeten mee. Zet in het formulier een korte zin bij het tekstveld: "Je tekst gaat via onze server en Google naar je telefoon." |
| **Server** | Een migratie (`0013_habit_reminders.sql`), alleen uitbreiden: op `push_subscriptions` een jsonb-kolom (standaard leeg) met de meldingen voor de komende drie dagen, met een eigen groottebeperking (de bestaande `summary` mag 4000 bytes zijn en dat is te krap met namen en teksten; denk aan ± 16000). Er komt **geen** aparte aan/uit-kolom: een rij met een lijst is genoeg. Een manier om een dubbele melding te voorkomen: per melding en dag één claim, zoals nu bij `last_evening_date`. De Edge Function (`send-reminders`) krijgt een nieuwe soort melding met `isDue`, een korte `GRACE` en een `composeHabit`; Remco plakt hem met de hand in het dashboard. Een oude app schrijft de kolom niet, dus gebeurt er dan niets. Migratie eerst lokaal, daarna bij de release. |
| **Android** | Geen nieuwe plugin: dezelfde FCM-melding met een ander bericht en hetzelfde kanaal. Geen nieuwe APK nodig voor de melding zelf. |
| **Release** | Op `develop` of een `feature/<naam>`-branch. Geen versieverhoging, APK of RELEASES-regel voor de uitbreiding; Remco beslist wat een echte release is. De migratie hoort bij de release en moet vóór de nieuwe app op productie staan. |

## Acceptatiecriteria en tests

1. **Wanneer:** een melding voor een dag verschijnt alleen als de taak die dag aan de beurt is; "1 dag ervoor" kijkt naar de dag erna (de voorbereiding op dinsdag voor woensdag). Niet bij overslaan, opgeven, pauze, een overgeslagen dag of buiten de looptijd. Een melding op de dag zelf niet als de taak al af is, een melding dagen ervoor wel. Een flexibele taak alleen voor een ingeplande dag, ook voor een melding een dag ervoor; verschuift de planning, dan verschuift de melding mee; is hij niet ingepland, dan komt er niets; wordt hij ingepland nadat het moment voorbij is, dan komt er niets achteraf. Geen melding voor een doorgeschoven kaart.
2. **Server:** een melding komt binnen het venster van het gekozen moment, niet te laat, één keer per melding en dag (ook bij twee gelijktijdige runs), niet voor een apparaat zonder meldingen; de lijst blijft binnen de grootte (de app kapt af en houdt de dichtstbijzijnde meldingen); een andere gebruiker ziet niets.
3. **Tekst en titel:** de eigen tekst komt letterlijk in de melding (zonder opmaak of tekens die er niet horen), een lege tekst geeft de standaardtekst, de titel is de habitnaam.
4. **Terugwaarts:** een habit zonder `reminders`, een oude back-up en een oude app werken ongewijzigd.
5. **Schermen:** geen zijwaarts scrollen in het formulier op 320 px met tekst op 200%, het blok en de knoppen zijn met het toetsenbord te bedienen. `tools/layout-check.mjs` krijgt een stap voor het formulier (alleen draaien op verzoek van Remco).
6. **Documenten:** `PRIVACY.md` noemt de nieuwe gegevens (een test eist dat elke opgeslagen kolom erin staat), `DATAMODEL.md` en `nl.js` kloppen.

## Open beslispunten

1. **Hoeveel meldingen per habit.** *Aanbevolen: hooguit 3.* Genoeg voor "voorbereiding de dag ervoor, een herinnering op de dag zelf en nog een".
2. **Hoeveel dagen ervoor.** *Aanbevolen: 0 tot en met 7*, als keuzelijst. Alternatief: alleen "op de dag zelf" en "de dag ervoor".
3. **Maximale lengte van de tekst.** *Aanbevolen: 120 tekens*; een melding op het vergrendelscherm toont toch maar een paar regels.
4. **Titel van de melding.** *Aanbevolen: de naam van de habit*, de tekst als inhoud. Alternatief: alleen jouw tekst als titel.
5. **Flexibele taken.** *Besloten (Remco): alleen voor een dag waarop je hem hebt ingepland, ook voor een melding dagen ervoor.*
6. **Hoe ver vooruit de lijst gaat.** *Aanbevolen: drie dagen*, zodat er geen stortvloed aan meldingen komt als je de app dagenlang niet opent (rustig) en de lijst klein blijft. Een melding die 7 dagen ervoor wil, rekent dan nog steeds goed: de app kijkt naar de dag van de taak, niet naar de datum van de melding.
7. **Welke vinkjes uit "Direct meenemen"** (testknop, snelkeuze, "Meldingen aanzetten" in het formulier) wil je in V1?
