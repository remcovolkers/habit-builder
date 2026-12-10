# Doorschuiven: wat je miste staat de volgende dag gewoon op de lijst

Status: **gebouwd** · 2026-12-10 · bouwt voort op [PLAN.md](PLAN.md) (Vandaag, herstelmoment) en [LOSSE-AFSPRAKEN.md](LOSSE-AFSPRAKEN.md) (daar schuift een afspraak al zo door) · werkwijze: [WERKWIJZE.md](WERKWIJZE.md)

## Het probleem

Na een of meer dagen niet in de app kijken moest er van alles worden ingehaald: herstelblokken, "Even kijken", een stapel die vol liep. Wat je miste en niet vanzelf terugkomt (een taak met een vaste weekdag) verdween bovendien van de lijst, zodat je het zelf moest onthouden.

## Wat het doet

Een taak met **vaste weekdagen** waarvan de laatste geplande dag is gemist, staat ook op de volgende dagen op Vandaag, tot je er iets over zegt.

| Regel | Gedrag |
|---|---|
| Eén kaart per habit | Meerdere gemiste dagen geven één kaart ("Van maandag"). Valt vandaag zelf ook op een geplande dag, dan is het dezelfde kaart en komt er geen tweede |
| Rustig | Alleen "Van gisteren" (of de datum) in de kaartregel. Geen waarschuwing, geen herstelblok |
| Het gat blijft | De gemiste dag blijft **gemist** in de heatmap, de reeks, de sterkte en de punten. Afvinken legt de check-in op vandaag, niet op de gemiste dag |
| Voortgang telt het niet dubbel | Het week- en maandoverzicht en het dagdetail laten doorgeschoven kaarten weg: het gat staat op zijn eigen dag en vandaag wordt er niet langer van |
| Het antwoord sluit het af | Afvinken, overslaan of opgeven op een dag na de gemiste dag (en vóór vandaag) haalt hem van de lijst. Vandaag afvinken houdt hem vandaag in beeld |
| Hoe ver terug | Hooguit 14 dagen (zoals terugwerkend invullen) |
| Niet doorgeschoven | Een dag die je zelf opgaf ("ga ik niet doen"), een overgeslagen of gepauzeerde dag, en alleen op de echte vandaag (kijk je terug naar een dag, dan zie je wat toen gepland stond) |

Taken met "N× per week of maand" stonden al in de stapel en een vaste dag in de maand blijft open tot het einde van de maand: die hoefden niet te veranderen.

## Waar

[buildToday](../src/domain/today.js) (`carriedUnit`, `carry`), [buildDayView](../src/app/day-view.js) en de overzichten in [overview.js](../src/app/overview.js) (die zetten `carry` uit). De kaart toont het label in [habit-card.js](../src/ui/components/habit-card.js). Bij een doorgeschoven kaart op een dag waarop de taak niet gepland stond ontbreekt "Ga ik niet doen" (er is dan niets om op te geven); Overslaan haalt hem wel van de lijst.

Geen nieuwe gegevens, dus geen migratie.

## Ook gedempt op Vandaag (2026-12-10)

| Wat | Nu |
|---|---|
| **Aandacht** ("Even kijken": stil, mislukte week of maand) | Niet meer op Vandaag. Het staat nog in de weekterugblik in Voortgang, waar je kunt reageren. De ochtendmelding verandert niet |
| **De stapel** (Oningepland) | Eén rustige lijst: geen kop "Dreigt te falen", geen rode rand of badge "Risico", geen hoofdknop voor wat krap wordt en geen waarschuwing "Laatste kans van de maand". Wat het krapst is staat nog wel bovenaan; hoogstens vier kaarten in beeld, de rest ingeklapt |
| **Plan je week en Habits** | Ongewijzigd: daar mag "dreigt te falen" nog wel, want daar kijk je er bewust naar |

De review-melding en het herstelblok op een gewone dagkaart zijn niet aangeraakt.

## Controles

- `tests/domain/today.test.js`: één kaart per habit, ontdubbelen met de gewone kaart, afsluiten door een antwoord, 14 dagen, pauze, opgeven, alleen de echte vandaag, het gat blijft.
- `tests/app/v1-features.test.js`: Vandaag toont hem, Voortgang (overzicht, dagdetail) niet.
