# <ONDERWERP>: <korte titel in gewone taal>

Status: **voorstel** · YYYY-MM-DD · bouwt voort op [PLAN.md](PLAN.md) (§…) en [ANDER-DOCUMENT.md](ANDER-DOCUMENT.md) · werkwijze: [WERKWIJZE.md](WERKWIJZE.md)

> Sjabloon voor `docs/<ONDERWERP>.md`. Haal deze regel weg. Houd het kort: een tabel of lijst waar het kan. Zet het document ook in de index van `docs/README.md`.

## Het probleem

Wat gaat er nu mis of ontbreekt, in gewone taal. Wanneer merk je het?

- *Telefoon (onderweg, één hand, ochtend of avond):* …
- *Desktop (thuis, overzicht, planning):* …

## Wat het doet (V1)

| Regel | Gedrag |
|---|---|
| … | … |

- [ ] Kerneis 1
- [ ] Kerneis 2
- [ ] Kerneis 3

## Ideeën van de analist ("wat past hier logisch bij?")

### Consistentiescan: waar komt hetzelfde patroon terug?
- [ ] **Vandaag / de widget:** …
- [ ] **Habits, formulier en detailpagina:** …
- [ ] **Voortgang (week, maand, dagdetail, terugblik):** …
- [ ] **Export/import, sync en meldingen:** …
- [ ] **Instellingen, "Zo werkt het", introductie:** …

### Direct meenemen (V1)
- [ ] **[Idee]:** waarom het aansluit en welke bestaande schermen er beter van worden.

### Later (V2)
- [ ] **[Idee]:** waardevol, maar bewust nu niet.

### Bewust buiten scope
- Wat we niet bouwen en waarom.

## Impact

| Onderdeel | Wat verandert er |
|---|---|
| **Schermen** | Telefoon (390 px en 320 px, ook met tekst op 200%), desktop (zijbalk en kolommen), beide thema's, tikvlakken van minstens 44 px, niets zijwaarts scrollen. Welke nieuwe teksten komen in `src/content/nl.js`, welke iconen komen uit de bestaande set? |
| **Rust** | Maakt het Vandaag langer? Voelt een gemiste of overgeslagen dag nog steeds als gewoon, zonder alarm? |
| **Gegevens** | Nieuw veld of nieuwe lijst? `validateHabit` of een andere validatie, `src/app/backup.js` (export en import), [DATAMODEL.md](DATAMODEL.md). Oude records zonder het veld: wat is de standaard? |
| **Privacy** | Gaat er iets nieuws naar de server of naar anderen toe? Dan [PRIVACY.md](PRIVACY.md) bijwerken (een test eist dat elke opgeslagen kolom erin staat). |
| **Server** | Migratie in `supabase/migrations/` (alleen uitbreiden, achterwaarts compatibel, eerst lokaal), de Edge Function, de 4000 bytes van `summary`. Of: geen servermigratie nodig. |
| **Android** | Schil, FCM, widget: verandert er iets, of werkt het mee zonder nieuwe APK? |
| **Release** | Geen versieverhoging, APK of RELEASES-regel voor een uitbreiding; Remco beslist wat een echte release is. Wel op `develop` of een `feature/<naam>`-branch. |

## Acceptatiecriteria en tests

1. **Functioneel:** meetbare regels, bijvoorbeeld "een habit zonder het veld gedraagt zich als voorheen".
2. **Telefoon en desktop:** geen zijwaarts scrollen, niets afgeknipt, blad en lijsten bruikbaar met grote tekst.
3. **Tests:** welke `tests/domain`-, `tests/app`- en `tests/server`-tests komen erbij; wat moet `tools/layout-check.mjs` weten (alleen draaien op verzoek van Remco).

## Open beslispunten

1. **Keuze A:** optie 1 *(aanbevolen, omdat …)* of optie 2.
2. **Keuze B:** welke vinkjes uit "Direct meenemen" wil je in V1?
