import type { ContractKind } from "./schema.js";

/**
 * Invulvelden en voorbeeldteksten per soort contract (B90).
 *
 * LET OP: de teksten zijn VOORBEELDEN om de module te kunnen gebruiken en testen. Ze zijn niet juridisch
 * gecontroleerd. Vervang ze (Beheer → Contracten → Sjablonen) door teksten die een jurist heeft bekeken (O39).
 *
 * Opmaak van een sjabloon:
 *   # Titel            ## Kop            - opsommingsteken
 *   {veld}             invulveld (zie FIELDS en de algemene velden)
 *   [[als veld]] … [[einde]]           alleen tonen als het veld "ja" of ingevuld is
 *   [[als veld=waarde]] … [[einde]]    alleen tonen bij die waarde
 */

export type FieldType = "text" | "textarea" | "date" | "number" | "money" | "yesno" | "select";
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  help?: string;
}

/** Altijd beschikbaar; het CRM vult ze zelf in. */
export const AUTO_FIELDS: { key: string; label: string }[] = [
  { key: "contractnummer", label: "Contractnummer" },
  { key: "datum", label: "Datum van versturen" },
  { key: "gecko_naam", label: "Gecko: naam" },
  { key: "gecko_adres", label: "Gecko: adres" },
  { key: "gecko_kvk", label: "Gecko: KvK-nummer" },
  { key: "gecko_btw", label: "Gecko: btw-nummer" },
  { key: "gecko_vertegenwoordiger", label: "Gecko: tekent namens Gecko" },
  { key: "partij_naam", label: "Wederpartij: naam" },
  { key: "partij_adres", label: "Wederpartij: adres" },
  { key: "partij_kvk", label: "Wederpartij: KvK-nummer" },
  { key: "partij_btw", label: "Wederpartij: btw-nummer" },
  { key: "ondertekenaar", label: "Wederpartij: naam ondertekenaar" },
  { key: "ondertekenaar_functie", label: "Wederpartij: functie ondertekenaar" },
  { key: "ondertekenaar_email", label: "Wederpartij: e-mail ondertekenaar" },
];

export const KIND_LABEL: Record<ContractKind, string> = {
  employment: "Arbeidsovereenkomst",
  supplier: "Leveranciersovereenkomst",
  installer: "Samenwerkingsovereenkomst installatiepartner",
  dpa: "Verwerkersovereenkomst",
};

export const FIELDS: Record<ContractKind, FieldDef[]> = {
  employment: [
    { key: "adres", label: "Woonadres", type: "text", required: true, help: "Straat en huisnummer, postcode en plaats" },
    { key: "geboortedatum", label: "Geboortedatum", type: "date", required: true },
    { key: "functie", label: "Functie", type: "text", required: true },
    { key: "startdatum", label: "Datum in dienst", type: "date", required: true },
    { key: "contractsoort", label: "Soort contract", type: "select", options: ["bepaalde tijd", "onbepaalde tijd"], required: true },
    { key: "einddatum", label: "Einddatum (bij bepaalde tijd)", type: "date" },
    { key: "uren_per_week", label: "Uren per week", type: "number", required: true },
    { key: "bruto_salaris", label: "Bruto salaris per maand", type: "money", required: true },
    { key: "proeftijd", label: "Proeftijd", type: "select", options: ["geen", "1 maand", "2 maanden"], required: true },
    { key: "vakantiedagen", label: "Vakantiedagen per jaar (bij fulltime)", type: "number", required: true },
    { key: "standplaats", label: "Standplaats", type: "text", required: true },
    { key: "cao", label: "Cao (leeg = geen cao)", type: "text" },
    { key: "concurrentiebeding", label: "Concurrentie- en relatiebeding", type: "yesno", required: true },
  ],
  supplier: [
    { key: "onderwerp", label: "Wat levert de leverancier", type: "textarea", required: true, help: "Bijv. thuisbatterijen en omvormers van merk X" },
    { key: "startdatum", label: "Ingangsdatum", type: "date", required: true },
    { key: "looptijd_maanden", label: "Looptijd (maanden)", type: "number", required: true },
    { key: "levertijd_dagen", label: "Levertijd (werkdagen)", type: "number", required: true },
    { key: "betaaltermijn_dagen", label: "Betaaltermijn (dagen)", type: "number", required: true },
    { key: "garantie_jaren", label: "Garantie (jaren)", type: "number", required: true },
  ],
  installer: [
    { key: "werkzaamheden", label: "Werkzaamheden", type: "textarea", required: true, help: "Bijv. installatie van thuisbatterijen en warmtepompen" },
    { key: "werkgebied", label: "Werkgebied", type: "text", required: true },
    { key: "startdatum", label: "Ingangsdatum", type: "date", required: true },
    { key: "looptijd_maanden", label: "Looptijd (maanden)", type: "number", required: true },
    { key: "opzegtermijn_maanden", label: "Opzegtermijn (maanden)", type: "number", required: true },
    { key: "betaaltermijn_dagen", label: "Betaaltermijn facturen (dagen)", type: "number", required: true },
    { key: "boete_niet_verschijnen", label: "Vergoeding bij niet verschijnen", type: "money", required: true },
  ],
  dpa: [
    { key: "hoofdovereenkomst", label: "Hoort bij (hoofdovereenkomst)", type: "text", required: true, help: "Bijv. de samenwerkingsovereenkomst installatiepartner" },
    { key: "doel", label: "Doel van de verwerking", type: "textarea", required: true },
    { key: "categorieen", label: "Soorten persoonsgegevens", type: "textarea", required: true },
    { key: "bewaartermijn", label: "Bewaartermijn", type: "text", required: true },
    { key: "startdatum", label: "Ingangsdatum", type: "date", required: true },
  ],
};

/** Standaardwaarden bij een nieuw contract (de opsteller kan ze aanpassen). */
export const DEFAULT_VALUES: Record<ContractKind, Record<string, string>> = {
  employment: { contractsoort: "bepaalde tijd", proeftijd: "1 maand", vakantiedagen: "25", standplaats: "Haarlem", concurrentiebeding: "nee", uren_per_week: "40" },
  supplier: { looptijd_maanden: "12", levertijd_dagen: "10", betaaltermijn_dagen: "30", garantie_jaren: "10" },
  installer: { looptijd_maanden: "12", opzegtermijn_maanden: "2", betaaltermijn_dagen: "14", boete_niet_verschijnen: "250" },
  dpa: {
    doel: "Het uitvoeren van installatie-, service- en opleverwerkzaamheden bij klanten van Gecko, inclusief planning, communicatie met de klant en het opstellen van opleverrapporten.",
    categorieen: "Naam, adres, telefoonnummer en e-mailadres van klanten; gegevens over de woning en de installatie; foto's van de installatie; handtekening bij oplevering.",
    bewaartermijn: "zolang nodig voor de opdracht, en uiterlijk 7 jaar (fiscale bewaarplicht)",
  },
};

const BANNER = "> VOORBEELDTEKST — niet juridisch gecontroleerd. Vervang deze tekst voordat u het contract echt gebruikt.";

export const DEFAULT_TEMPLATES: Record<ContractKind, string> = {
  employment: `# Arbeidsovereenkomst

${BANNER}

## Partijen

- {gecko_naam}, gevestigd te {gecko_adres}, ingeschreven bij de KvK onder nummer {gecko_kvk}, rechtsgeldig vertegenwoordigd door {gecko_vertegenwoordiger}, hierna: "de werkgever";
- {partij_naam}, wonende te {partij_adres}, geboren op {geboortedatum}, hierna: "de werknemer".

## Artikel 1 – Functie en standplaats

De werknemer treedt in dienst in de functie van {functie}. De standplaats is {standplaats}. De werknemer verricht ook andere passende werkzaamheden die redelijkerwijs van hem of haar kunnen worden verlangd.

## Artikel 2 – Duur

De arbeidsovereenkomst gaat in op {startdatum}.
[[als contractsoort=bepaalde tijd]]
De overeenkomst is aangegaan voor bepaalde tijd en eindigt van rechtswege op {einddatum}, zonder dat opzegging nodig is. De werkgever laat uiterlijk een maand vóór de einddatum schriftelijk weten of de overeenkomst wordt voortgezet (aanzegging).
[[einde]]
[[als contractsoort=onbepaalde tijd]]
De overeenkomst is aangegaan voor onbepaalde tijd.
[[einde]]

## Artikel 3 – Proeftijd

[[als proeftijd=geen]]
Er geldt geen proeftijd.
[[einde]]
[[als proeftijd=1 maand]]
Er geldt een proeftijd van één maand.
[[einde]]
[[als proeftijd=2 maanden]]
Er geldt een proeftijd van twee maanden.
[[einde]]

## Artikel 4 – Arbeidsduur en salaris

De arbeidsduur is {uren_per_week} uur per week. Het bruto salaris bedraagt {bruto_salaris} per maand bij deze arbeidsduur. De werknemer heeft daarnaast recht op 8% vakantietoeslag, uitbetaald in de maand mei.

## Artikel 5 – Vakantie

De werknemer heeft recht op {vakantiedagen} vakantiedagen per jaar bij een volledige werkweek, naar rato van de arbeidsduur.

## Artikel 6 – Cao en pensioen

[[als cao]]
Op deze overeenkomst is de {cao} van toepassing.
[[einde]]
Over een eventuele pensioenregeling worden afzonderlijke afspraken gemaakt.

## Artikel 7 – Geheimhouding

De werknemer houdt alles wat hij of zij tijdens de dienstbetrekking te weten komt over de werkgever, klanten en partners geheim, ook na het einde van de dienstbetrekking. Klantgegevens worden alleen gebruikt voor het werk en volgens het privacybeleid van de werkgever.

[[als concurrentiebeding=ja]]
## Artikel 8 – Concurrentie- en relatiebeding

Het is de werknemer gedurende de dienstbetrekking en twaalf maanden daarna niet toegestaan om in Nederland werkzaam te zijn voor een onderneming die gelijke of soortgelijke diensten levert als de werkgever, of contact te onderhouden met klanten van de werkgever met wie de werknemer in het laatste jaar zakelijk contact had. Bij een overeenkomst voor bepaalde tijd geldt dit beding alleen vanwege de volgende zwaarwegende bedrijfsbelangen: [VOORBEELD — motivering invullen].
[[einde]]

## Slotbepaling

Deze overeenkomst is opgemaakt op {datum} en elektronisch ondertekend door beide partijen.
`,

  supplier: `# Leveranciersovereenkomst

${BANNER}

## Partijen

- {gecko_naam}, gevestigd te {gecko_adres}, KvK {gecko_kvk}, vertegenwoordigd door {gecko_vertegenwoordiger}, hierna: "Gecko";
- {partij_naam}, gevestigd te {partij_adres}, KvK {partij_kvk}, vertegenwoordigd door {ondertekenaar} ({ondertekenaar_functie}), hierna: "de leverancier".

## Artikel 1 – Onderwerp

De leverancier levert aan Gecko: {onderwerp}

## Artikel 2 – Looptijd

Deze overeenkomst gaat in op {startdatum} en geldt voor {looptijd_maanden} maanden. Daarna wordt zij steeds stilzwijgend met twaalf maanden verlengd, tenzij een partij uiterlijk twee maanden voor het einde schriftelijk opzegt.

## Artikel 3 – Bestellen en levering

- Gecko bestelt per order. De leverancier bevestigt elke order binnen twee werkdagen.
- De levertijd is {levertijd_dagen} werkdagen na orderbevestiging, op het adres dat Gecko opgeeft (magazijn, installatiepartner of klant).
- Bij dreigende vertraging meldt de leverancier dit direct, met een nieuwe leverdatum.

## Artikel 4 – Prijzen en betaling

Prijzen staan in de geldende prijslijst die partijen schriftelijk afspreken. Prijswijzigingen gelden pas na schriftelijke aankondiging met een termijn van ten minste dertig dagen; lopende orders worden tegen de oude prijs geleverd. Gecko betaalt binnen {betaaltermijn_dagen} dagen na ontvangst van een correcte factuur.

## Artikel 5 – Kwaliteit en garantie

De leverancier staat in voor nieuwe producten die voldoen aan de geldende Europese normen en certificeringen. Op de producten geldt een garantie van {garantie_jaren} jaar. Bij een gebrek levert de leverancier kosteloos vervanging en vergoedt redelijke kosten van uitwisseling.

## Artikel 6 – Aansprakelijkheid

De aansprakelijkheid van partijen is beperkt tot directe schade, tot ten hoogste het bedrag dat in het betreffende jaar onder deze overeenkomst is gefactureerd, behalve bij opzet of grove schuld.

## Artikel 7 – Toepasselijk recht

Op deze overeenkomst is Nederlands recht van toepassing. Geschillen worden voorgelegd aan de bevoegde rechter in het arrondissement Noord-Holland.

Opgemaakt op {datum} en elektronisch ondertekend door beide partijen.
`,

  installer: `# Samenwerkingsovereenkomst installatiepartner

${BANNER}

## Partijen

- {gecko_naam}, gevestigd te {gecko_adres}, KvK {gecko_kvk}, vertegenwoordigd door {gecko_vertegenwoordiger}, hierna: "Gecko";
- {partij_naam}, gevestigd te {partij_adres}, KvK {partij_kvk}, vertegenwoordigd door {ondertekenaar} ({ondertekenaar_functie}), hierna: "de installatiepartner".

## Artikel 1 – Opdracht

De installatiepartner voert in opdracht van Gecko bij klanten van Gecko de volgende werkzaamheden uit: {werkzaamheden}. Werkgebied: {werkgebied}. Er is geen sprake van een arbeidsovereenkomst; de installatiepartner werkt zelfstandig en voor eigen rekening en risico.

## Artikel 2 – Looptijd en opzegging

Deze overeenkomst gaat in op {startdatum} en geldt voor {looptijd_maanden} maanden. Daarna wordt zij stilzwijgend voor onbepaalde tijd voortgezet. Beide partijen kunnen opzeggen met een opzegtermijn van {opzegtermijn_maanden} maanden. Lopende opdrachten worden afgemaakt.

## Artikel 3 – Planning en uitvoering

- De installatiepartner houdt zijn beschikbaarheid bij in het partnerportaal van Gecko en accepteert opdrachten via dat portaal.
- De installatiepartner verschijnt op de afgesproken tijd. Bij niet verschijnen zonder tijdige afmelding (uiterlijk 24 uur vooraf) is een vergoeding van {boete_niet_verschijnen} per gemiste afspraak verschuldigd.
- Het werk wordt uitgevoerd volgens de geldende normen (o.a. NEN 1010), de installatievoorschriften van de fabrikant en de checklists van Gecko.
- Na afloop levert de installatiepartner via het portaal een volledig opleverrapport aan, met foto's en de handtekening van de klant.

## Artikel 4 – Vergoeding en facturering

De installatiepartner ontvangt per opdracht de vergoeding volgens de tarievenlijst in het portaal. Gecko maakt de facturen namens de installatiepartner op (zelffacturering); de installatiepartner gaat daarmee akkoord en controleert de facturen. Gecko betaalt binnen {betaaltermijn_dagen} dagen na goedkeuring van het opleverrapport.

## Artikel 5 – Kwaliteit, garantie en verzekering

De installatiepartner staat in voor de kwaliteit van het werk en herstelt gebreken in het werk binnen twee jaar na oplevering kosteloos. De installatiepartner heeft een passende bedrijfsaansprakelijkheidsverzekering en toont de polis op verzoek.

## Artikel 6 – Klantcontact en geheimhouding

De installatiepartner treedt op namens Gecko en spreekt klanten niet aan voor eigen opdrachten. Gegevens van klanten worden alleen gebruikt voor de opdracht. Voor de verwerking van persoonsgegevens sluiten partijen een aparte verwerkersovereenkomst.

## Artikel 7 – Toepasselijk recht

Op deze overeenkomst is Nederlands recht van toepassing. Geschillen worden voorgelegd aan de bevoegde rechter in het arrondissement Noord-Holland.

Opgemaakt op {datum} en elektronisch ondertekend door beide partijen.
`,

  dpa: `# Verwerkersovereenkomst

${BANNER}

## Partijen

- {gecko_naam}, gevestigd te {gecko_adres}, KvK {gecko_kvk}, vertegenwoordigd door {gecko_vertegenwoordiger}, hierna: "verwerkingsverantwoordelijke";
- {partij_naam}, gevestigd te {partij_adres}, KvK {partij_kvk}, vertegenwoordigd door {ondertekenaar} ({ondertekenaar_functie}), hierna: "verwerker".

Deze verwerkersovereenkomst hoort bij: {hoofdovereenkomst}. Zij voldoet aan artikel 28 van de Algemene verordening gegevensbescherming (AVG).

## Artikel 1 – Onderwerp en doel

De verwerker verwerkt persoonsgegevens uitsluitend in opdracht van de verwerkingsverantwoordelijke, voor het volgende doel: {doel}

## Artikel 2 – Persoonsgegevens

Soorten persoonsgegevens: {categorieen}
Betrokkenen: klanten (particulieren) van de verwerkingsverantwoordelijke.

## Artikel 3 – Verplichtingen van de verwerker

- De verwerker verwerkt de gegevens alleen op schriftelijke instructie van de verwerkingsverantwoordelijke.
- Iedereen die bij de verwerker toegang heeft tot de gegevens, is tot geheimhouding verplicht.
- De verwerker neemt passende technische en organisatorische beveiligingsmaatregelen, zoals toegang via een persoonlijk account met tweestapsverificatie en het niet bewaren van klantgegevens buiten het portaal van Gecko.
- De verwerker schakelt geen andere verwerkers (subverwerkers) in zonder voorafgaande schriftelijke toestemming.
- De verwerker helpt de verwerkingsverantwoordelijke bij verzoeken van betrokkenen (inzage, correctie, verwijdering) en bij een gegevensbeschermingseffectbeoordeling.
- Gegevens worden niet doorgegeven buiten de Europese Economische Ruimte.

## Artikel 4 – Datalekken

De verwerker meldt een (vermoedelijk) datalek zonder onnodige vertraging en in elk geval binnen 24 uur nadat hij het ontdekt, met alle informatie die nodig is voor een melding aan de Autoriteit Persoonsgegevens.

## Artikel 5 – Bewaartermijn en einde

De verwerker bewaart de gegevens {bewaartermijn}. Na afloop van de opdracht verwijdert of retourneert de verwerker alle persoonsgegevens, tenzij de wet bewaren verplicht.

## Artikel 6 – Controle

De verwerkingsverantwoordelijke mag de naleving van deze overeenkomst (laten) controleren. De verwerker verleent daaraan zijn medewerking.

## Artikel 7 – Duur

Deze overeenkomst gaat in op {startdatum} en duurt zolang de verwerker persoonsgegevens verwerkt voor de verwerkingsverantwoordelijke.

Opgemaakt op {datum} en elektronisch ondertekend door beide partijen.
`,
};

// ---------------------------------------------------------------- Weergave

const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
export const longDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
};
const money = (v: string) => {
  const n = Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(n) : v;
};

/** Waarde zoals die in de tekst komt. */
export function formatValue(def: FieldDef | undefined, raw: string | undefined) {
  const v = (raw ?? "").trim();
  if (!v) return "";
  if (!def) return v;
  if (def.type === "date") return longDate(v);
  if (def.type === "money") return money(v);
  if (def.type === "yesno") return v === "ja" || v === "true" ? "ja" : "nee";
  return v;
}

const PLACEHOLDER = /\{([a-z_]+)\}/g;

/** Welke invulvelden een sjabloon gebruikt (ook in [[als …]]). */
export function placeholdersIn(body: string) {
  const keys = new Set<string>();
  for (const m of body.matchAll(PLACEHOLDER)) keys.add(m[1]!);
  for (const m of body.matchAll(/\[\[als ([a-z_]+)(?:=[^\]]*)?\]\]/g)) keys.add(m[1]!);
  return [...keys];
}

export function knownKeys(kind: ContractKind) {
  return new Set([...AUTO_FIELDS.map((f) => f.key), ...FIELDS[kind].map((f) => f.key)]);
}

/** Vult het sjabloon in: voorwaardelijke blokken eerst, dan de velden. Ontbrekende waarden worden "[…]". */
export function fillTemplate(kind: ContractKind, body: string, values: Record<string, string>) {
  const defs = new Map(FIELDS[kind].map((f) => [f.key, f]));
  const truthy = (k: string) => {
    const v = (values[k] ?? "").trim();
    return v !== "" && v !== "nee" && v !== "false" && v !== "0";
  };
  const out: string[] = [];
  let keep: boolean[] = [];
  for (const line of body.split("\n")) {
    const open = /^\s*\[\[als ([a-z_]+)(?:=([^\]]*))?\]\]\s*$/.exec(line);
    if (open) {
      const [, key, want] = open;
      keep.push(want === undefined ? truthy(key!) : (values[key!] ?? "").trim() === want.trim());
      continue;
    }
    if (/^\s*\[\[einde\]\]\s*$/.test(line)) {
      keep = keep.slice(0, -1);
      continue;
    }
    if (keep.every(Boolean)) out.push(line);
  }
  return out
    .join("\n")
    .replace(PLACEHOLDER, (_m, key: string) => formatValue(defs.get(key), values[key]) || "[…]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type Block = { type: "title" | "heading" | "paragraph" | "item" | "note"; text: string };

/** Ingevulde tekst naar blokken, voor het scherm en de pdf. */
export function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: "paragraph", text: para.join(" ") });
    para = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    if (line.startsWith("## ")) {
      flush();
      blocks.push({ type: "heading", text: line.slice(3) });
    } else if (line.startsWith("# ")) {
      flush();
      blocks.push({ type: "title", text: line.slice(2) });
    } else if (line.startsWith("- ")) {
      flush();
      blocks.push({ type: "item", text: line.slice(2) });
    } else if (line.startsWith("> ")) {
      flush();
      blocks.push({ type: "note", text: line.slice(2) });
    } else para.push(line);
  }
  flush();
  return blocks;
}
