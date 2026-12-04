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
