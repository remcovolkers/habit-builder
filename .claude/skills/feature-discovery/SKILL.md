---
name: feature-discovery
description: Begeleid feature discovery voor Habit Builder bij een grote nieuwe feature, een nieuw scherm of een uitbreiding van het datamodel, de sync of de meldingen. Scant de app op soortgelijke plekken, denkt proactief mee en schrijft een ontwerpdocument in docs/ om samen te beoordelen vóór er code komt.
---

# Feature discovery (Habit Builder)

Gebruik dit zodra Remco een grote nieuwe feature, een nieuw scherm, een uitbreiding van het datamodel of de meldingen, of een breder productidee noemt. Voor een kleine aanpassing of een bugfix is dit te zwaar: doe die gewoon.

Dezelfde werkwijze staat uitgebreid in de agent [business-analyst](../../agents/business-analyst.md); lees daar de domeinkennis (rust boven druk, privacy, release-discipline).

## Stappen

1. **Verken de huidige app en scan app-breed.** Lees [PLAN.md](../../../docs/PLAN.md), de index in [docs/README.md](../../../docs/README.md) en het ontwerpdocument dat het dichtst bij het idee ligt. Zoek in `src/` naar alle soortgelijke plekken en herbruikbare helpers (bijvoorbeeld alle plekken waar een habit-kaart of een blad voorkomt). Schrijf nog **geen** code.
2. **Stel alleen gerichte keuzes scherp (maximaal 3 tot 5 vragen).** Gebruik AskUserQuestion met een aanbevolen optie, of zet open keuzes bovenaan het document als de richting al duidelijk is.
3. **Denk proactief mee.** Benoem eerst alle vergelijkbare schermen en onderdelen waar hetzelfde patroon hoort (`[ ]`-vinkjes), daarna logische vervolgstappen, telefoon versus desktop, wat er in export/import en sync moet, en wat het voor privacy en meldingen betekent.
4. **Leg het ontwerpdocument vast.** Een Nederlands document `docs/<ONDERWERP-IN-HOOFDLETTERS>.md` op basis van [references/feature-brief-template.md](./references/feature-brief-template.md), met een Status-regel bovenaan, en een regel in de index van [docs/README.md](../../../docs/README.md). Controleer met `node --test tests/docs-links.test.js`.
5. **Pauzeer voor de beoordeling.** Geef een link naar het document, vat de kern en je beste aanvullende ideeën samen, en vraag om akkoord of keuzes vóór er een technisch plan of code komt.

## Afspraken van Remco

- Bouwen gebeurt op `develop` of een `feature/<naam>`-branch, nooit rechtstreeks op `main` ([WERKWIJZE.md](../../../docs/WERKWIJZE.md)).
- Een uitbreiding of onderhoud krijgt **geen** versieverhoging, APK of RELEASES-regel. Wat een echte release is bepaalt Remco.
- Wijzigingen aan de server zijn eerst uitbreiden, achterwaarts compatibel en eerst lokaal getest.
