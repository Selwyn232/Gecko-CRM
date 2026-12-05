import { createHash } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import type { DbOrTx } from "../../db/client.js";
import { birdClient, BirdError } from "./client.js";
import { contactLookups } from "./schema.js";

/**
 * Controle van telefoonnummers en e-mailadressen bij het invoeren van een klant (Bird Lookup).
 * Alleen een hint voor de medewerker: opslaan wordt nooit geblokkeerd.
 */
export interface LookupHint {
  /** ok = in orde; warning = let op; error = bestaat (vrijwel zeker) niet; unavailable = niet te controleren. */
  status: "ok" | "warning" | "error" | "unavailable";
  message: string;
  /** E-mail: voorgestelde correctie bij een tikfout. */
  suggestion?: string;
  /** Telefoon: mobile, fixed_line, voip, … */
  lineType?: string;
}

export const LOOKUP_CACHE_DAYS = 30;

let fetchImpl: typeof fetch = (...a) => fetch(...a);
/** Voor tests. */
export function setLookupFetcher(f: typeof fetch) {
  fetchImpl = f;
}

/** Telefoonnummer naar internationaal formaat; Nederlandse notatie (06…, 020…) wordt +31…. Null = geen nummer. */
export function toE164(input: string): string | null {
  let v = input.replace(/[\s().\-/]/g, "");
  if (v.startsWith("00")) v = `+${v.slice(2)}`;
  else if (/^0[1-9]/.test(v)) v = `+31${v.slice(1)}`;
  else if (/^31[1-9]\d{8}$/.test(v)) v = `+${v}`;
  return /^\+[1-9]\d{7,14}$/.test(v) ? v : null;
}

const hash = (kind: string, v: string) => createHash("sha256").update(`${kind}:${v}`).digest("hex");

const LINE: Record<string, string> = {
  fixed_line: "Vast nummer: geen WhatsApp of sms mogelijk. Vraag ook een 06-nummer.",
  voip: "Internetnummer (VoIP): sms en WhatsApp komen mogelijk niet aan.",
  toll_free: "Gratis servicenummer: dit is geen nummer van een persoon.",
  premium_rate: "Betaalnummer (090x): dit is geen nummer van een persoon.",
  service: "Servicenummer: dit is geen nummer van een persoon.",
};

function phoneHint(r: { line_type?: string; country_code?: string | null }): LookupHint {
  const lt = r.line_type ?? "unknown";
  if (lt === "mobile") return { status: "ok", message: r.country_code && r.country_code !== "NL" ? `Mobiel nummer (${r.country_code})` : "Mobiel nummer", lineType: lt };
  if (LINE[lt]) return { status: "warning", message: LINE[lt]!, lineType: lt };
  return { status: "ok", message: "Nummer bestaat", lineType: lt };
}

function emailHint(r: { result?: string; reason?: string; did_you_mean?: string; delivery_confidence?: number; flags?: string[] }): LookupHint {
  switch (r.result) {
    case "valid":
      return { status: "ok", message: "E-mailadres bestaat" };
    case "typo":
      return { status: "warning", message: r.did_you_mean ? `Tikfout? Bedoelt u ${r.did_you_mean}?` : "Dit adres lijkt een tikfout te bevatten", ...(r.did_you_mean ? { suggestion: r.did_you_mean } : {}) };
    case "undeliverable":
      return {
        status: "error",
        message: r.reason === "invalid_domain" ? "Dit domein bestaat niet of ontvangt geen e-mail" : r.reason === "disposable_domain" ? "Wegwerpadres: mail komt na korte tijd niet meer aan" : "Dit e-mailadres bestaat niet",
      };
    case "risky":
      return { status: "warning", message: r.flags?.includes("disposable") ? "Wegwerpadres: mail komt na korte tijd niet meer aan" : "Bezorging onzeker; controleer het adres met de klant" };
    default:
      // neutral of onbekend: op de score afgaan
      return (r.delivery_confidence ?? 50) < 30 ? { status: "warning", message: "Bezorging onzeker; controleer het adres met de klant" } : { status: "ok", message: "Domein ontvangt e-mail" };
  }
}

export async function lookupContact(db: DbOrTx, apiKey: string | undefined, kind: "phone" | "email", raw: string): Promise<LookupHint> {
  const value = kind === "phone" ? toE164(raw) : raw.trim();
  if (kind === "phone" && !value) return { status: "error", message: "Geen geldig telefoonnummer (bijv. 06 12345678)" };
  if (kind === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value!)) return { status: "error", message: "Geen geldig e-mailadres" };
  if (!apiKey) return { status: "unavailable", message: "Controle niet ingesteld" };
  const h = hash(kind, value!);
  const [cached] = await db
    .select({ result: contactLookups.result })
    .from(contactLookups)
    .where(and(eq(contactLookups.kind, kind), eq(contactLookups.valueHash, h), gt(contactLookups.createdAt, new Date(Date.now() - LOOKUP_CACHE_DAYS * 86_400_000))));
  if (cached) return cached.result as LookupHint;

  const post = birdClient(apiKey, fetchImpl);
  let hint: LookupHint;
  try {
    if (kind === "phone") {
      const { data } = await post<{ line_type?: string; country_code?: string | null }>("/v1/lookup/phone-number", { phone_number: value }, { idempotencyKey: `gecko-lookup/${h}` });
      hint = phoneHint(data);
    } else {
      const { data } = await post<Parameters<typeof emailHint>[0]>("/v1/lookup/email", { email: value }, { idempotencyKey: `gecko-lookup/${h}` });
      hint = emailHint(data);
    }
  } catch (err) {
    // E22000: geen geldig nummer (niet in rekening gebracht). Andere fouten: niet blokkeren.
    if (err instanceof BirdError && err.code === "E22000") hint = { status: "error", message: "Dit telefoonnummer bestaat niet" };
    else return { status: "unavailable", message: "Controle lukt nu niet" };
  }
  await db
    .insert(contactLookups)
    .values({ kind, valueHash: h, result: hint })
    .onConflictDoUpdate({ target: [contactLookups.kind, contactLookups.valueHash], set: { result: hint, createdAt: new Date() } });
  return hint;
}

export async function purgeLookups(db: DbOrTx) {
  await db.delete(contactLookups).where(lt(contactLookups.createdAt, new Date(Date.now() - LOOKUP_CACHE_DAYS * 86_400_000)));
}
