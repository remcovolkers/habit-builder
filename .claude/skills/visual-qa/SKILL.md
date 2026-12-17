---
name: visual-qa
description: Voer visuele QA uit op Habit Builder na een wijziging aan UI, styling, layout of navigatie: headless Edge of Chrome op telefoon en desktop, geïsoleerd van de eigen browser van Remco. Gebruik het voor een pull request of release.
---

# Visuele QA (Habit Builder)

Gebruik dit na een wijziging aan een scherm, blad, styling of navigatie, om het zelf in een echte browser te zien vóór er een pull request of release komt. De kritische beoordeling zelf staat in de agent [ui-ux-reviewer](../../agents/ui-ux-reviewer.md).

## 1. Wat je wel en niet zelf draait

- `npm test`: altijd goed om te draaien (logica, data, thema's, guardrails; geen browser).
- **`npm run check:layout` en `npm run audit:scroll`: alleen op verzoek van Remco.** Ze duren minuten en lopen in GitHub (workflow Integratie, job `layout`) al mee. Draai ze dus niet uit jezelf; zeg in je rapport dat je dat niet deed en welke stap erbij hoort. Wil Remco een onderdeel, dan draait `LAYOUT_ONLY=<onderdeel> npm run check:layout` er één.
- Heeft een wijziging een bestaande stap in `tools/layout-check.mjs` kapot gemaakt (bijvoorbeeld een kaart die van plek is), pas dan het script aan zodat het het nieuwe gedrag toetst; doe dat in dezelfde wijziging, anders faalt de GitHub-job.

## 2. Zelf kijken in een geïsoleerde browser

1. Start de app: `npm run serve` (http://localhost:5173/). Zonder Supabase werkt het gevulde testaccount uit `tools/lib/stub-data.mjs`.
2. Start een headless Edge of Chrome met een **tijdelijk profiel** en een eigen DevTools-poort (het patroon staat bovenin `tools/layout-check.mjs` en `tools/scroll-audit.mjs`; kies een andere poort dan 5175 en 9338 als die kunnen draaien). Stop alleen de processen die je zelf gestart hebt, en ruim het profiel op.
3. Zet de afmeting met `Emulation.setDeviceMetricsOverride` en maak schermafbeeldingen in de scratchpad. Bekijk ze met Read.
4. Gebruik **nooit** de eigen browser van Remco (Claude in Chrome, de ingebouwde browser, DevTools-MCP) tenzij hij daar uitdrukkelijk om vraagt.

Weergaven om minimaal te bekijken:

| Weergave | Afmeting |
|---|---|
| telefoon | 390×844 |
| kleine telefoon | 320×568 |
| kleine telefoon, grote tekst | 320×568 met tekst op 200% |
| desktop | 1280×700 |
| groot scherm | 1920×1080 |

Open per geraakt scherm ook het blad of de dialoog, de lege staat en beide thema's.

## 3. De invarianten van deze app

- **Nooit zijwaarts scrollen:** `document.documentElement.scrollWidth <= window.innerWidth`, ook met grote tekst (pinch-zoom staat bewust uit).
- **Tikvlakken van minstens 44×44 px** voor alles wat je kunt aantikken.
- **Scrollen ([SCROLLEN.md](../../../docs/SCROLLEN.md)):** op desktop scrolt de pagina niet als geheel; de kop blijft staan en elke kolom of lijst scrolt zelf. Een open blad verschuift de pagina erachter niet en de zijbalk blijft staan.
- **Niets wordt afgeknipt:** alles is te bereiken door te scrollen; geen overlappende knoppen, de zwevende knop dekt de laatste kaart niet af.
- **Rust op Vandaag:** geen waarschuwingsblokken, rode randen of "Risico"-badges; doorgeschoven kaarten dragen alleen een label ("Van gisteren").
- **Beide thema's, één iconenset, geen emoji** in de interface; teksten uit `src/content/nl.js`.
- **Geen console-fouten** tijdens navigeren en klikken.
- **Geen `innerHTML`, geen `dvh` in hoogtes** (guardrail-tests; `npm test` vangt het).

## 4. Rapportformaat

Sluit af zoals in de agent `ui-ux-reviewer` beschreven staat:

- **Verdict:** `GO` of `NO-GO (eerst fixen)`
- **Blokkerende problemen:** scherm + oorzaak + oplossing
- **Dit kan logischer:** *Nu → Logischer (waarom)*
- **Telefoon en desktop:** eerlijke observaties, 1 tot 3 verbeterkansen, en welke controles in `tools/layout-check.mjs` nog ontbreken
