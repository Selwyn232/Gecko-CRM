# Contracten (B90)

Eigen module voor het opstellen en elektronisch laten ondertekenen van contracten. Functioneel vergelijkbaar met
gangbare tekendiensten, in Gecko-stijl. Geen externe tekendienst nodig.

## Soorten (fase 1)

| Soort | Partij | Automatisch | Bijzonderheden |
|---|---|---|---|
| Arbeidsovereenkomst | Medewerker / monteur in loondienst | Bij nieuwe medewerker | Alleen zichtbaar voor de directie (Selwyn); ID-kopie verplicht; CRM-account pas na ondertekening |
| Leveranciers / inkoop | Leverancier | Handmatig | Tekenbevoegdheid vastleggen (functie); KvK-gegevens uit de organisatie |
| Samenwerking installatiepartner | Installatiepartner | Bij nieuwe partner | **Inplannen pas na ondertekening** (samen met verwerkersovereenkomst) |
| Verwerkersovereenkomst | Partijen met klantgegevens | Bij nieuwe partner (en op verzoek) | AVG art. 28 |

## Ondertekenen

- Link per ondertekenaar; volgorde: wederpartij eerst, daarna Gecko (Selwyn, enige tekenbevoegde).
- Controle: **sms-code** naar het mobiele nummer + **getekende handtekening** (ook geschikt voor proeftijd en
  concurrentiebeding). Sms via **Bird** (voorheen MessageBird).
- Bewijsrapport: naam, e-mail, telefoon (gemaskeerd), tijdstippen, IP-adres, apparaat, documenthash (SHA-256).
- Getekende pdf met bewijspagina en verzegeling (hash); later eventueel erkend certificaat (fase 2).
- Weigeren met reden; intrekken door Gecko; herinnering bij niet tekenen.

## Sjablonen

- Bestaande teksten van Selwyn (Word/pdf) worden omgezet naar sjablonen met invulvelden.
- Daarna aan te passen in het CRM (editor, versies; een getekend contract houdt de tekst van toen).
- Invulvelden uit het CRM: naam, adres, KvK, btw, functie, startdatum, uren, salaris, tarieven, looptijd e.d.
- Laat de teksten juridisch controleren; de module geeft geen juridisch advies.

## Beheer

- Pagina **Contracten**: overzicht met filters (soort, partij, status, verloopdatum).
- Per organisatie, medewerker: getekende contracten op de kaart.
- Verloop: herinnering **3 maanden vooraf** (o.a. aanzegtermijn tijdelijk contract).
- Rechten: `contracts.manage` (directie); arbeidsovereenkomsten en ID-kopieën alleen met `contracts.hr`.
- ID-kopieën versleuteld opgeslagen; bewaartermijn tot 5 jaar na uitdienst.

## Fasen

1. Kern: soorten hierboven, sjablonen, ondertekenen met sms + handtekening, pdf + bewijs, rechten, koppeling
   aan partner (verplicht voor inplannen) en medewerker (account na tekenen, ID-kopie).
2. Beheer: herinneringen, versies, intrekken/weigeren, erkend certificaat voor verzegeling.
3. Uitbreiding: iDIN of paspoortcontrole via een erkende partij.

## Stand fase 1 (5-12-2026)

Gebouwd en live:

- **Vier voorbeeldsjablonen** (arbeidsovereenkomst, leveranciers, samenwerking installatiepartner, verwerkersovereenkomst),
  gemarkeerd als **VOORBEELDTEKST**: niet juridisch gecontroleerd. Vervang ze (Contracten → Sjablonen) door de
  gecontroleerde teksten voordat er echte contracten uitgaan. Opslaan maakt een nieuwe versie; een verstuurd contract
  houdt zijn eigen tekst. Onbekende invulvelden worden geweigerd.
- Opmaak sjablonen: `# titel`, `## kop`, `- opsomming`, `> opmerking`, invulveld `{veld}`, alleen-als-blok
  `[[als veld]] … [[einde]]` of `[[als veld=waarde]] … [[einde]]`. Ontbrekend gegeven verschijnt als `[…]`.
- **Velden arbeidsovereenkomst** (voorstel, niet expliciet bevestigd): woonadres, geboortedatum, functie, datum in dienst,
  bepaalde/onbepaalde tijd + einddatum, uren per week, bruto maandsalaris, proeftijd, vakantiedagen, standplaats,
  cao (optioneel), concurrentie- en relatiebeding (ja/nee).
- **Ondertekenen**: link per e-mail (30 dagen geldig) → code op de telefoon via Bird Verify (WhatsApp of sms; max 5 per
  uur, 30 s tussen codes, 5 pogingen) → handtekening tekenen → akkoord. Arbeidsovereenkomst: ID-kopie verplicht,
  versleuteld opgeslagen, alleen te openen met `contracts.hr` (wordt gelogd).
- Daarna tekent **Gecko in het CRM** (ingelogd met 2FA; recht `contracts.sign`; de verzender is de Gecko-ondertekenaar).
  Dan maakt het CRM de **pdf** (tekst, handtekeningen, bewijspagina, hash op elke pagina) en mailt de wederpartij een
  downloadlink (1 jaar geldig).
- Weigeren met reden, intrekken met reden, herinnering (nieuwe link).
- **Rechten**: `contracts.manage` (leveranciers, partners, verwerkers), `contracts.hr` (arbeidsovereenkomsten),
  `contracts.sign` (tekent namens Gecko). De beheerder heeft ze alle drie.
- **Inplannen**: een installatiepartner komt pas in de planning als zowel de samenwerkings- als de
  verwerkersovereenkomst getekend zijn. **Overgang** (voorstel): partners die vóór 6-12-2026 bestonden mogen tot en met
  **5-1-2027** zonder contracten worden ingepland. In testmodus geldt de check niet; uit te zetten met de instelling
  "Installatiepartner pas inplannen na getekende …".
- **Account medewerker**: knop "CRM-account aanmaken" verschijnt pas als de arbeidsovereenkomst door beide partijen is
  getekend; de medewerker krijgt een uitnodiging.
- Contractbestanden (handtekeningen, pdf, ID-kopie) zijn niet via de gewone bestandsroute op te vragen.

Nog niet (fase 2): herinnering 3 maanden voor verloop, contracten op de organisatie- en gebruikerskaart, automatisch
klaarzetten bij een nieuwe partner/medewerker, bewaartermijn ID-kopie automatisch, erkend certificaat.
