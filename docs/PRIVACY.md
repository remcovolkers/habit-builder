# Privacyverklaring Habit Builder

Laatst bijgewerkt: december 2026, bij de habit-coach

Habit Builder is een hobbyproject van **Remco Volkers** (een particulier, geen bedrijf). Hij is verantwoordelijk voor de gegevens die je in de app invult. Contact: **remco.volkers1@gmail.com**.

## Kort samengevat

- Je habits blijven standaard **alleen op je eigen apparaat**.
- Maak je een account, dan staat een kopie ook op een server, zodat je je gegevens op meer apparaten hebt en ze niet kwijtraken.
- **Vrienden en de ranglijst staan standaard uit.** Alleen als je zelf meedoet, zien je vrienden je naam en je punten. Nooit je e-mailadres, de namen van je habits of je notities.
- Er is **geen tracking, geen reclame en geen analyse**. Je gegevens worden niet verkocht of gedeeld met adverteerders.
- Je kunt je gegevens altijd downloaden en je account en alle gegevens op de server zelf verwijderen, in de app onder Instellingen.

## Welke gegevens

**Zonder account** (alleen op je apparaat, in de opslag van je browser):
- je habits, check-ins, pauzes, planning, prestaties, automatisme-cijfers, wekelijkse reviews, je losse afspraken (de tekst, de dag en het dagdeel), de dagen waarop je een taak in een ander dagdeel zette, je dagreflecties (een cijfer van 1 tot 5 en je korte notitie bij een dag) en de redenen die je geeft als een taak bleef liggen of je hem opgaf (met je eventuele toelichting en je plan);
- je instellingen (naam voor de begroeting, tijdzone, dagwissel).

**Met een account** komt daar bij:
- je **e-mailadres** (bij inloggen met Google ook de naam en profielfoto-URL die Google meestuurt; de app gebruikt die niet);
- een **kopie van de gegevens hierboven** op de server, gekoppeld aan jouw account en alleen voor jou leesbaar, met als enige uitzondering wat je zelf deelt met vrienden (zie hieronder, en alleen als je meedoet);
- technische gegevens die nodig zijn om in te loggen (een sessiesleutel in je browser);
- **alleen als je de ochtendherinnering aanzet**, per apparaat: in de browser het adres waar je browser meldingen naartoe laat sturen (met de sleutels om die versleuteld te sturen), in de Android-app het meldingstoken dat Google (Firebase Cloud Messaging) aan jouw telefoon en deze app geeft, het tijdstip dat je koos, je tijdzone, je voornaam, en per dag van de komende week vijf getallen: hoeveel gewoontes er gepland staan, hoeveel taken er in je stapel liggen, hoeveel taken om aandacht vragen en of je week- en maandreview nog openstaan. **De namen van je gewoontes horen daar niet bij.**
- **alleen als je bij een habit zelf een melding instelt** (en de meldingen op dat apparaat aanstaan): per melding de naam van de habit, het tijdstip en de tekst die jij schreef, voor de komende drie dagen, op de dag waarop de melding komt. De server heeft dat nodig om de melding op het juiste moment te sturen. De naam van de habit staat al op de server als onderdeel van je gegevens hierboven; nieuw is dat hij ook in de melding zelf staat, en dus op je vergrendelscherm. Zet er geen gevoelige gegevens in die je niet op een server of een vergrendelscherm wilt hebben. De server onthoudt daarnaast per melding en dag dat hij verstuurd is (een sleutel en de datum, korte tijd, geen tekst).

**Alleen als je meedoet met vrienden en de ranglijst** (je zet dat zelf aan, en kunt het weer uitzetten):
- je **gebruikersnaam** (3 tot 20 tekens, door jou gekozen) en je **weergavenaam**, dezelfde naam als in Instellingen en op Vandaag. Iedereen die je gebruikersnaam precies kent, kan je vinden en je een verzoek sturen. Er is geen lijst van gebruikers en er kan niet gezocht worden op een deel van een naam of op e-mailadres;
- met wie je **bevriend** bent en welke **verzoeken** er open staan. Een geweigerd verzoek wordt onthouden (zonder dat de afzender het ziet) zodat dezelfde persoon je 30 dagen niet opnieuw kan vragen. Die notitie blijft staan tot een van jullie het account verwijdert;
- je **uitnodigingslinks**: de database bewaart alleen een onleesbare versie van de code en hoeveel mensen er via de link vrienden werden (alleen een aantal, geen namen). De link verloopt na 7 dagen, kan door hooguit 25 mensen gebruikt worden en je kunt hem intrekken. **Wie een geldige link heeft, ziet daarmee je weergavenaam, ook zonder account** (zodat het welkomstscherm kan zeggen wie uitnodigt). Niets anders van jou;
- een **samenvatting** die de app op je eigen apparaat berekent en bijwerkt zolang je meedoet: je punten van de laatste 7 dagen, het aantal afgeronde taken, je reeks in dagen, het aantal habits dat je doet, de dag waarop je voor het laatst iets afvinkte en de dag van de berekening. Dit is alles wat je vrienden van je habits te zien krijgen;
- een korte **teller** van je zoek-, verzoek- en uitnodigingsacties, om raden en lastigvallen tegen te gaan. Rijen ouder dan twee dagen worden opgeruimd zodra je weer zo'n actie doet, en ze verdwijnen in elk geval met je account.

**Alleen als je feedback stuurt** (in de app, met of zonder account; je beslist zelf of je het doet):
- de **soort feedback** die je koos (idee, probleem, vraag of compliment), **de tekst van je feedback**, **de pagina waarop je zat** en **de versie van de app**, zodat ik begrijp waar het over gaat. Meer gaat er niet mee: geen naam, geen gegevens over je habits en geen apparaatgegevens;
- **het e-mailadres van je account**, en alleen als je bent ingelogd én "Je mag me hierover mailen" aanvinkt. Dan is het bericht ook aan je account gekoppeld, en verdwijnt het als je je account verwijdert. Zonder het vinkje (of zonder account) is het bericht anoniem: er wordt niets bijgehouden over wie het stuurde, ook niet hoe vaak;
- het bericht is alleen te lezen door mij als beheerder van de app. Ik gebruik het om de app te verbeteren en, als je het vinkje aanzette, om je te antwoorden. Ik bewaar het tot ik het heb afgehandeld en verwijder het daarna, uiterlijk na een jaar.

**Alleen als je een agenda koppelt** (in Instellingen, per apparaat; je beslist zelf of je het doet en kunt het weer uitzetten):
- **Google Agenda via het geheime iCal-adres** (alleen met een account): het **adres** en de **afspraken** van ongeveer een maand (titel, dag, tijd en de naam van de agenda) worden **alleen op je eigen apparaat** bewaard. Ze gaan niet mee in de synchronisatie, de back-up of naar de server. Het adres werkt als een wachtwoord: wie het heeft, kan je hele agenda lezen. Om de agenda op te halen stuurt de app het adres naar een Edge Function van Supabase, die het bij Google ophaalt en de agenda terugstuurt. **Die functie bewaart en logt het adres en de agenda niet.** Daarna staat de agenda alleen nog op je apparaat. Wil je het adres ongeldig maken, kies dan in Google Agenda "Geheim adres opnieuw instellen";
- **De agenda van je telefoon** (alleen in de Android-app): de app vraagt je om toestemming om de agenda te lezen (alleen lezen, nooit schrijven). De afspraken worden op je telefoon gelezen en alleen op je telefoon bewaard; er gaat **niets** naar de server of naar Google (de agenda van de telefoon kan wel zelf met Google synchroniseren, maar dat doet je telefoon, niet Habit Builder);
- **Afvinken**: wat je op Vandaag afvinkt blijft op je apparaat, als een onleesbaar nummer met de dag erbij (zonder de titel van de afspraak), en wordt na twee weken opgeruimd. Het gaat niet mee in de synchronisatie;
- **Ontkoppelen, uitloggen en je account verwijderen** wissen het adres en de afspraken van je apparaat. Uitloggen en je account verwijderen wissen ook wat je afvinkte.

**Alleen als je de habit-coach gebruikt** (opt-in per habit, in V1 alleen beschikbaar voor beheerders):
- op je habit-record staan je eigen afspraaktekst, je actieve actieplan en hoogstens de laatste 5 korte sessiesamenvattingen. Die synchroniseren mee zoals de rest van je habit en staan in je back-up; volledige chattranscripten worden niet opgeslagen;
- alleen wanneer je actief een coach-gesprek opent, stuurt de Edge Function `habit-coach` de naam van die habit, je afspraaktekst, een samenvatting van de laatste 14 dagen (statussen, redenen en notities, inclusief bewuste uitzonderingen), eerdere sessiesamenvattingen en de berichten van dat gesprek naar de **Google Gemini API** om het antwoord te maken. **De server bewaart en logt je gesprekken niet.** Zet geen gevoelige gegevens in je afspraak of berichten die je niet met Google Gemini wilt delen.

**Wat je vrienden niet zien:** je e-mailadres, de namen van je habits, je losse afspraken, je dagreflecties, je agenda, je coach-afspraken en actieplannen, je cues, "waarom"-teksten, notities en reviews, wat je op welk tijdstip afvinkt, en je andere gegevens.

Je habit-namen, de tekst van je losse afspraken, de notitie bij een dagreflectie (en de titels uit je agenda, als je die koppelt), cues, "waarom"-teksten, notities, reviews en de toelichting en het plan bij een reden zijn vrije tekst die jij schrijft. Zet er geen gevoelige gegevens in die je niet op een server wilt hebben.

## Waarvoor

Uitsluitend om de app te laten werken: je habits tonen, je voortgang berekenen, je gegevens synchroniseren en je laten inloggen. De grondslag is dat dit nodig is om de dienst te leveren die jij vraagt (en voor de inlogmail: je eigen verzoek).

De gegevens voor vrienden en de ranglijst gebruik ik alleen om die functie te laten werken: vrienden vinden en bevestigen, en jullie punten naast elkaar zetten. De grondslag is je **toestemming**: je zet het zelf aan en kunt het op elk moment uitzetten.

Als beheerder van de app kan ik zien **hoeveel** accounts er zijn en hoeveel daarvan vandaag iets hebben gesynchroniseerd. Dat zijn alleen aantallen, zonder namen of e-mailadressen, en er wordt er niets extra voor bewaard.

## Met wie gedeeld

Alleen met de diensten die de app laten draaien (verwerkers):

| Dienst | Waarvoor |
|---|---|
| **Supabase** | opslag van je account en gegevens, en het inloggen. Ook het doorgeven van je agenda als je Google Agenda koppelt: een functie haalt hem bij Google op en stuurt hem naar je apparaat, zonder iets te bewaren |
| **Google** | inloggen met Google, en het versturen van de inlogcode per e-mail (via Gmail). Ook Google Agenda als je die koppelt: Google krijgt het verzoek om je agenda met jouw geheime adres, vanaf de server van Supabase |
| **Google (Gemini API)**, alleen als je de habit-coach gebruikt | het genereren van antwoorden, reflectievragen en een voorstel voor je actieplan tijdens een open coach-gesprek, via een Edge Function van Supabase die zelf niets bewaart of logt |
| **GitHub** | het aanbieden van de app zelf (GitHub Pages); GitHub ziet daarbij je IP-adres zoals bij elke website |
| **Iemand met jouw uitnodigingslink** (ook zonder account) | ziet je weergavenaam en niets anders, zolang de link geldt |
| **Je vrienden** (andere gebruikers van de app, alleen als je meedoet en zij door jou of door een uitnodigingslink als vriend zijn bevestigd) | zien je weergavenaam, gebruikersnaam en de samenvatting hierboven. Zij kunnen je niet vinden zonder je exacte gebruikersnaam of een link die jij deelde |
| **De meldingsdienst van je browser** (bij Chrome en Android: Google, bij Edge: Microsoft, bij Firefox: Mozilla) | het afleveren van de ochtendmelding, alleen als je die aanzet. De inhoud is versleuteld; de dienst ziet dat er een melding voor jouw apparaat is, niet wat erin staat |
| **Google (Firebase Cloud Messaging)**, alleen in de Android-app | het afleveren van de meldingen op je telefoon, alleen als je die aanzet. Anders dan bij een browser is dit bericht niet versleuteld voor Google: Google ziet de tekst van de melding. Bij de ochtendmelding is dat je voornaam en hoeveel gewoontes er vandaag op je lijst staan, niet de namen. Bij een melding die je bij een habit zelf instelde is dat de naam van de habit en de tekst die je schreef |

Verder niemand, tenzij een wet dat afdwingt.

## Cookies en opslag in je browser

De app gebruikt geen tracking-cookies. Wel bewaart je browser lokale opslag (IndexedDB en localStorage) met je gegevens, je inlogsessie en een paar voorkeuren (zoals "zetje om in te loggen weggeklikt"). Dat is nodig voor de werking.

## Hoe lang

Zolang je het apparaat of je account gebruikt. Verwijder je je account in de app, dan worden je account en alle bijbehorende gegevens direct van de server gewist, ook je profiel, je vriendschappen, je uitnodigingen en je samenvatting, en de feedback die aan je account gekoppeld was. Anonieme feedback kan ik niet aan jou terugvinden en blijft dus staan tot ik hem afhandel (uiterlijk een jaar).

**Zet je vrienden en de ranglijst uit**, dan verdwijn je direct uit de lijsten en zoekresultaten van anderen, wordt je samenvatting gewist en worden je uitnodigingslinks ingetrokken. Je gebruikersnaam en je vriendschappen blijven bewaard (gepauzeerd, onzichtbaar voor anderen), zodat je ze terugkrijgt als je later weer meedoet. Wil je ook die kwijt, verwijder dan je account. Kopieën in back-ups van de hostingdienst kunnen daarna nog kort bestaan. Gegevens op je eigen apparaat blijven staan tot je ze zelf wist.

## Jouw rechten

Je kunt inzage, correctie, overdracht (de back-up als JSON-bestand in Instellingen) en verwijdering vragen. Veel kun je zelf in de app (zoals je naam wijzigen, vrienden verwijderen, een verzoek weigeren of intrekken, en vrienden uitzetten). Voor de rest mail je het contactadres hierboven. Ben je het niet eens met hoe ik met je gegevens omga, dan kun je een klacht indienen bij de **Autoriteit Persoonsgegevens** (autoriteitpersoonsgegevens.nl).

## Beveiliging

Verkeer loopt via HTTPS. Op de server kan elke gebruiker alleen zijn eigen gegevens lezen of wijzigen (beveiliging per rij in de database). De tabellen voor vrienden en de ranglijst zijn voor niemand rechtstreeks te lezen: alles loopt via een paar vaste functies, die je alleen de gegevens geven die hierboven staan. Een vriend ziet je samenvatting pas nadat jullie wederzijds bevriend zijn. Het is een hobbyproject: er is geen garantie dat het nooit misgaat, daarom raad ik aan af en toe een back-up te downloaden.

## Wijzigingen

Verandert er iets wezenlijks aan hoe de app met gegevens omgaat, dan pas ik deze verklaring aan en pas ik de datum bovenaan aan. Eerdere versies zijn terug te vinden in de geschiedenis van deze repository.
