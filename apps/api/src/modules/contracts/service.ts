import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Config } from "../../config.js";
import type { Db, DbOrTx } from "../../db/client.js";
import type { ActorContext } from "../../lib/context.js";
import { decryptBytes, encryptBytes, randomToken, sha256 } from "../../lib/crypto.js";
import { todayIso } from "../../lib/dates.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { recordAudit } from "../audit/service.js";
import { rolePermissions, roles, userRoles, users } from "../auth/schema.js";
import { maskPhone, normalizeMobile } from "../auth/service.js";
import type { CodeSender } from "../auth/sms.js";
import { ADMIN_ROLE_KEY } from "../auth/permissions.js";
import { button, escapeHtml, layout } from "../email/layout.js";
import { sendEmail } from "../email/service.js";
import type { EmailTransport } from "../email/transport.js";
import { files } from "../files/schema.js";
import { loadFile, MAX_FILE_BYTES, saveFile, sniff } from "../files/storage.js";
import { organizations } from "../organizations/schema.js";
import { getCompany } from "../quotes/links.js";
import { getSetting } from "../settings/service.js";
import { sendInvite } from "../users/invites.js";
import { createUser } from "../users/service.js";
import { contractPdf, type PdfSigner } from "./pdf.js";
import { CONTRACT_KINDS, contractSigners, contracts, contractTemplates, type ContractKind } from "./schema.js";
import { AUTO_FIELDS, DEFAULT_TEMPLATES, DEFAULT_VALUES, FIELDS, fillTemplate, KIND_LABEL, knownKeys, placeholdersIn, toBlocks } from "./templates.js";

export interface ContractDeps {
  config: Config;
  transport: EmailTransport | null;
  codes: CodeSender | null;
}

const LINK_DAYS = 30;
const CODE_MINUTES = 10;
const CODE_COOLDOWN_MS = 30_000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const REMOTE = "remote";

/** Bestaande installatiepartners mogen tot deze datum zonder getekende contracten worden ingepland (overgang). */
export const PARTNER_GRACE = { createdBefore: new Date("2026-12-06T00:00:00+01:00"), until: "2027-01-05" };

export const contractNumber = (n: number) => `C-${String(n).padStart(5, "0")}`;
export const isKind = (k: string): k is ContractKind => (CONTRACT_KINDS as readonly string[]).includes(k);

const canSee = (actor: ActorContext, kind: string) => kind !== "employment" || actor.permissions.has("contracts.hr");
function assertCanSee(actor: ActorContext, kind: string) {
  if (!canSee(actor, kind)) throw forbidden("missing_permission", "Arbeidsovereenkomsten zijn alleen zichtbaar met het recht contracts.hr");
}

// ---------------------------------------------------------------- Sjablonen

/** Seed: voorbeeldsjabloon per soort als er nog geen is. */
export async function ensureDefaultTemplates(db: DbOrTx) {
  for (const kind of CONTRACT_KINDS) {
    const [t] = await db.select({ id: contractTemplates.id }).from(contractTemplates).where(eq(contractTemplates.kind, kind)).limit(1);
    if (!t) await db.insert(contractTemplates).values({ kind, version: 1, name: `${KIND_LABEL[kind]} (voorbeeld)`, body: DEFAULT_TEMPLATES[kind] });
  }
}

async function latestTemplate(db: DbOrTx, kind: ContractKind) {
  const [t] = await db.select().from(contractTemplates).where(eq(contractTemplates.kind, kind)).orderBy(desc(contractTemplates.version)).limit(1);
  if (!t) throw notFound("Sjabloon");
  return t;
}

export async function listTemplates(db: DbOrTx, actor: ActorContext) {
  const rows = await db.select().from(contractTemplates).orderBy(asc(contractTemplates.kind), desc(contractTemplates.version));
  const visible = rows.filter((r) => canSee(actor, r.kind));
  return CONTRACT_KINDS.filter((k) => canSee(actor, k)).map((kind) => {
    const versions = visible.filter((r) => r.kind === kind);
    const current = versions[0]!;
    return {
      kind,
      label: KIND_LABEL[kind],
      current: current && { id: current.id, version: current.version, name: current.name, body: current.body, createdAt: current.createdAt },
      versions: versions.map((v) => ({ id: v.id, version: v.version, name: v.name, createdAt: v.createdAt })),
      fields: FIELDS[kind],
      autoFields: AUTO_FIELDS,
    };
  });
}

/** Sjabloon aanpassen = nieuwe versie. Onbekende invulvelden worden geweigerd (tikfout in {veld}). */
export async function saveTemplate(db: DbOrTx, actor: ActorContext, kind: ContractKind, input: { name: string; body: string }) {
  assertCanSee(actor, kind);
  const known = knownKeys(kind);
  const unknown = placeholdersIn(input.body).filter((k) => !known.has(k));
  if (unknown.length) throw badRequest("unknown_fields", `Onbekende invulvelden: ${unknown.map((k) => `{${k}}`).join(", ")}`);
  if (!/^#\s/m.test(input.body)) throw badRequest("no_title", "Begin de tekst met een titel (# Titel)");
  const prev = await latestTemplate(db, kind);
  const [t] = await db
    .insert(contractTemplates)
    .values({ kind, version: prev.version + 1, name: input.name.trim(), body: input.body.replace(/\r\n/g, "\n"), createdBy: actor.userId })
    .returning();
  await recordAudit(db, actor, { action: "contract_template.saved", entityType: "contract_template", entityId: t!.id, metadata: { kind, version: t!.version } });
  return t!;
}

// ---------------------------------------------------------------- Opstellen

type ContractRow = typeof contracts.$inferSelect;

function orgAddress(o: { street: string | null; houseNumber: string | null; postalCode: string | null; city: string | null }) {
  return [[o.street, o.houseNumber].filter(Boolean).join(" "), [o.postalCode, o.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

/** Waarden die het CRM zelf invult. */
async function autoValues(db: DbOrTx, c: ContractRow, geckoSignerName: string | null): Promise<Record<string, string>> {
  const company = await getCompany(db);
  const [org] = c.organizationId ? await db.select().from(organizations).where(eq(organizations.id, c.organizationId)) : [];
  const values = (c.values ?? {}) as Record<string, string>;
  return {
    contractnummer: contractNumber(c.number),
    datum: (c.sentAt ? todayIso(c.sentAt) : todayIso()).replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_m, y: string, mo: string, d: string) => `${Number(d)}-${Number(mo)}-${y}`),
    gecko_naam: company.name,
    gecko_adres: orgAddress(company as Parameters<typeof orgAddress>[0]),
    gecko_kvk: (company as { kvkNumber?: string | null }).kvkNumber ?? "",
    gecko_btw: (company as { vatNumber?: string | null }).vatNumber ?? "",
    gecko_vertegenwoordiger: geckoSignerName ?? "[…]",
    partij_naam: c.counterpartyName,
    partij_adres: c.kind === "employment" ? (values.adres ?? "") : org ? orgAddress(org) : "",
    partij_kvk: org?.kvkNumber ?? "",
    partij_btw: org?.vatNumber ?? "",
    ondertekenaar: c.signerName,
    ondertekenaar_functie: c.signerRole ?? "",
    ondertekenaar_email: c.signerEmail,
  };
}

function missingFields(kind: ContractKind, values: Record<string, string>) {
  const missing = FIELDS[kind].filter((f) => f.required && !(values[f.key] ?? "").trim()).map((f) => f.label);
  if (kind === "employment" && values.contractsoort === "bepaalde tijd" && !(values.einddatum ?? "").trim()) missing.push("Einddatum (bij bepaalde tijd)");
  return missing;
}

/** Wie tekent namens Gecko: de verzender als die het recht heeft, anders de eerste met het recht (B90: Selwyn). */
async function geckoSigner(db: DbOrTx, actor: ActorContext) {
  if (actor.userId && actor.permissions.has("contracts.sign")) {
    const [u] = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, actor.userId));
    if (u) return u;
  }
  throw forbidden("not_signer", "Alleen iemand die namens Gecko tekent (recht contracts.sign) kan een contract versturen");
}

const ContractCols = {
  id: contracts.id,
  number: contracts.number,
  kind: contracts.kind,
  title: contracts.title,
  status: contracts.status,
  counterpartyName: contracts.counterpartyName,
  organizationId: contracts.organizationId,
  userId: contracts.userId,
  signerName: contracts.signerName,
  signerEmail: contracts.signerEmail,
  startsOn: contracts.startsOn,
  endsOn: contracts.endsOn,
  sentAt: contracts.sentAt,
  signedAt: contracts.signedAt,
  createdAt: contracts.createdAt,
};

export async function listContracts(db: DbOrTx, actor: ActorContext, f: { kind?: string; status?: string; organizationId?: string; userId?: string; q?: string }) {
  const where = [
    f.kind ? eq(contracts.kind, f.kind) : undefined,
    f.status ? eq(contracts.status, f.status) : undefined,
    f.organizationId ? eq(contracts.organizationId, f.organizationId) : undefined,
    f.userId ? eq(contracts.userId, f.userId) : undefined,
    actor.permissions.has("contracts.hr") ? undefined : sql`${contracts.kind} <> 'employment'`,
    f.q ? sql`(${contracts.counterpartyName} ilike ${`%${f.q}%`} or ${contracts.title} ilike ${`%${f.q}%`})` : undefined,
  ].filter(Boolean);
  const rows = await db.select(ContractCols).from(contracts).where(and(...where)).orderBy(desc(contracts.createdAt)).limit(500);
  return rows.map((r) => ({ ...r, displayNumber: contractNumber(r.number), kindLabel: KIND_LABEL[r.kind as ContractKind] ?? r.kind }));
}

async function loadContract(db: DbOrTx, actor: ActorContext, id: string) {
  const [c] = await db.select().from(contracts).where(eq(contracts.id, id));
  if (!c) throw notFound("Contract");
  assertCanSee(actor, c.kind);
  return c;
}

export async function getContract(db: DbOrTx, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  const signers = await db.select().from(contractSigners).where(eq(contractSigners.contractId, id)).orderBy(asc(contractSigners.position));
  const kind = c.kind as ContractKind;
  const [tpl] = await db.select().from(contractTemplates).where(eq(contractTemplates.id, c.templateId));
  const geckoName = signers.find((s) => s.role === "gecko")?.name ?? (actor.permissions.has("contracts.sign") && actor.userId ? (await db.select({ n: users.name }).from(users).where(eq(users.id, actor.userId)))[0]?.n ?? null : null);
  const values = (c.values ?? {}) as Record<string, string>;
  const text = c.finalBody ?? fillTemplate(kind, tpl!.body, { ...(await autoValues(db, c, geckoName)), ...values });
  return {
    ...c,
    displayNumber: contractNumber(c.number),
    kindLabel: KIND_LABEL[kind],
    templateVersion: tpl?.version ?? null,
    fields: FIELDS[kind],
    missing: c.status === "draft" ? missingFields(kind, values) : [],
    /** Gegevens die het CRM zelf invult maar die ontbreken (bijv. KvK-nummer van de partner): staan als […] in de tekst. */
    gaps: c.status === "draft" ? (text.match(/\[…\]/g) ?? []).length : 0,
    blocks: toBlocks(text),
    signers: signers.map((s) => ({
      id: s.id,
      role: s.role,
      name: s.name,
      email: s.email,
      phone: s.phone ? maskPhone(s.phone) : null,
      status: s.status,
      viewedAt: s.viewedAt,
      signedAt: s.signedAt,
      declinedReason: s.declinedReason,
      hasIdCopy: Boolean(s.idCopyFileId),
      evidence: s.evidence,
      isMe: s.userId !== null && s.userId === actor.userId,
    })),
  };
}

const ContractInput = (kind: ContractKind, input: { values?: Record<string, string> }) => {
  const allowed = new Set(FIELDS[kind].map((f) => f.key));
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.values ?? {})) if (allowed.has(k)) values[k] = String(v ?? "").slice(0, 4000);
  return values;
};

export async function createContract(
  db: Db,
  actor: ActorContext,
  input: { kind: string; organizationId?: string | null; userId?: string | null; counterpartyName?: string | null; signerName: string; signerEmail: string; signerPhone: string; signerRole?: string | null; values?: Record<string, string> },
) {
  if (!isKind(input.kind)) throw badRequest("invalid_kind", "Onbekende soort contract");
  const kind = input.kind;
  assertCanSee(actor, kind);
  let counterpartyName = input.counterpartyName?.trim() || input.signerName.trim();
  if (kind !== "employment") {
    if (!input.organizationId) throw badRequest("organization_required", "Kies de organisatie (leverancier of installatiepartner)");
    const [org] = await db.select().from(organizations).where(eq(organizations.id, input.organizationId));
    if (!org) throw notFound("Organisatie");
    if (kind === "installer" && org.type !== "installation_partner") throw badRequest("invalid_partner", "Deze organisatie is geen installatiepartner");
    counterpartyName = org.name;
  }
  const tpl = await latestTemplate(db, kind);
  const values = { ...DEFAULT_VALUES[kind], ...ContractInput(kind, input) };
  const [c] = await db
    .insert(contracts)
    .values({
      kind,
      templateId: tpl.id,
      title: KIND_LABEL[kind],
      organizationId: kind === "employment" ? null : input.organizationId!,
      userId: input.userId ?? null,
      counterpartyName,
      signerName: input.signerName.trim(),
      signerEmail: input.signerEmail.trim().toLowerCase(),
      signerPhone: input.signerPhone.trim(),
      signerRole: input.signerRole?.trim() || null,
      values,
      createdBy: actor.userId,
    })
    .returning();
  await recordAudit(db, actor, { action: "contract.created", entityType: "contract", entityId: c!.id, metadata: { kind, counterparty: counterpartyName } });
  return c!;
}

export async function updateContract(
  db: Db,
  actor: ActorContext,
  id: string,
  input: { signerName?: string; signerEmail?: string; signerPhone?: string; signerRole?: string | null; counterpartyName?: string; values?: Record<string, string> },
) {
  const c = await loadContract(db, actor, id);
  if (c.status !== "draft") throw conflict("not_draft", "Alleen een concept kan worden gewijzigd");
  const kind = c.kind as ContractKind;
  const patch: Partial<typeof contracts.$inferInsert> = {};
  if (input.signerName !== undefined) patch.signerName = input.signerName.trim();
  if (input.signerEmail !== undefined) patch.signerEmail = input.signerEmail.trim().toLowerCase();
  if (input.signerPhone !== undefined) patch.signerPhone = input.signerPhone.trim();
  if (input.signerRole !== undefined) patch.signerRole = input.signerRole?.trim() || null;
  if (input.counterpartyName !== undefined && kind === "employment") patch.counterpartyName = input.counterpartyName.trim();
  if (input.values) patch.values = { ...((c.values ?? {}) as Record<string, string>), ...ContractInput(kind, input) };
  await db.update(contracts).set(patch).where(eq(contracts.id, id));
  return getContract(db, actor, id);
}

export async function deleteDraft(db: Db, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  if (c.status !== "draft") throw conflict("not_draft", "Alleen een concept kan worden verwijderd; trek een verstuurd contract in");
  await db.delete(contracts).where(eq(contracts.id, id));
  await recordAudit(db, actor, { action: "contract.deleted", entityType: "contract", entityId: id });
}

// ---------------------------------------------------------------- Versturen

const linkUrl = (config: Config, token: string) => `${config.APP_BASE_URL.replace(/\/$/, "")}/contract/${token}`;

export async function sendContract(db: Db, deps: ContractDeps, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  if (c.status !== "draft") throw conflict("not_draft", "Dit contract is al verstuurd");
  const kind = c.kind as ContractKind;
  const values = (c.values ?? {}) as Record<string, string>;
  const missing = missingFields(kind, values);
  if (missing.length) throw badRequest("missing_fields", `Vul eerst in: ${missing.join(", ")}`);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.signerEmail)) throw badRequest("invalid_email", "Geen geldig e-mailadres van de ondertekenaar");
  const phone = normalizeMobile(c.signerPhone);
  if (!deps.codes) throw badRequest("sms_unavailable", "Versturen van codes (Bird) is niet ingesteld; ondertekenen kan dan niet");
  const gecko = await geckoSigner(db, actor);
  const [tpl] = await db.select().from(contractTemplates).where(eq(contractTemplates.id, c.templateId));
  const sentAt = new Date();
  const finalBody = fillTemplate(kind, tpl!.body, { ...(await autoValues(db, { ...c, sentAt }, gecko.name)), ...values });
  const documentHash = sha256(`${contractNumber(c.number)}\n${finalBody}`);
  const token = randomToken();
  const startsOn = values.startdatum || null;
  const endsOn =
    kind === "employment" ? (values.contractsoort === "bepaalde tijd" ? values.einddatum || null : null) : values.looptijd_maanden && startsOn ? addMonths(startsOn, Number(values.looptijd_maanden)) : null;

  await db.transaction(async (tx) => {
    await tx.update(contracts).set({ status: "sent", finalBody, documentHash, sentAt, startsOn, endsOn, signerPhone: phone }).where(eq(contracts.id, id));
    await tx.insert(contractSigners).values([
      { contractId: id, role: "counterparty", position: 1, name: c.signerName, email: c.signerEmail, phone, tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) },
      { contractId: id, role: "gecko", position: 2, name: gecko.name, email: gecko.email ?? "", userId: gecko.id },
    ]);
    await recordAudit(tx, actor, { action: "contract.sent", entityType: "contract", entityId: id, metadata: { to: c.signerEmail, documentHash } });
  });

  const company = await getCompany(db);
  const url = linkUrl(deps.config, token);
  const first = c.signerName.split(/\s+/)[0] ?? c.signerName;
  const mail = await sendEmail(db, deps.transport, {
    to: c.signerEmail,
    subject: `${KIND_LABEL[kind]} van ${company.name} ter ondertekening`,
    template: "contract.sent",
    related: { type: "contract", id },
    fromName: null,
    html: layout(
      company,
      `<p>Beste ${escapeHtml(first)},</p>
<p>${escapeHtml(gecko.name)} van ${escapeHtml(company.name)} heeft je de <strong>${escapeHtml(KIND_LABEL[kind].toLowerCase())}</strong> (${contractNumber(c.number)}) gestuurd om digitaal te ondertekenen.</p>
<p>Je leest het contract, krijgt een code op je telefoon (${escapeHtml(maskPhone(phone))}) en zet je handtekening. Het duurt een paar minuten.</p>
${button(url, "Contract bekijken en ondertekenen")}
<p style="font-size:13px;color:#5f6b62">Deze link is persoonlijk en ${LINK_DAYS} dagen geldig. Stuur deze e-mail niet door. Vragen? Beantwoord deze e-mail.</p>`,
    ),
    text: `Beste ${first},\n\n${gecko.name} van ${company.name} heeft je de ${KIND_LABEL[kind].toLowerCase()} (${contractNumber(c.number)}) gestuurd om digitaal te ondertekenen.\n\nBekijken en ondertekenen: ${url}\n\nDeze link is persoonlijk en ${LINK_DAYS} dagen geldig.\n\n${company.name}`,
  });
  return { status: "sent" as const, emailStatus: mail.status, url: mail.status === "sent" ? null : url };
}

function addMonths(iso: string, months: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Herinnering / nieuwe link (de oude vervalt). */
export async function resendLink(db: Db, deps: ContractDeps, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  if (c.status !== "sent") throw conflict("not_sent", "Alleen een contract dat op de wederpartij wacht kan opnieuw worden verstuurd");
  const token = randomToken();
  await db
    .update(contractSigners)
    .set({ tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) })
    .where(and(eq(contractSigners.contractId, id), eq(contractSigners.role, "counterparty")));
  const company = await getCompany(db);
  const url = linkUrl(deps.config, token);
  const mail = await sendEmail(db, deps.transport, {
    to: c.signerEmail,
    subject: `Herinnering: ${KIND_LABEL[c.kind as ContractKind].toLowerCase()} ter ondertekening`,
    template: "contract.reminder",
    related: { type: "contract", id },
    fromName: null,
    html: layout(company, `<p>Beste ${escapeHtml(c.signerName.split(/\s+/)[0] ?? "")},</p><p>Het contract ${contractNumber(c.number)} staat nog voor je klaar om te ondertekenen.</p>${button(url, "Contract bekijken en ondertekenen")}`),
    text: `Het contract ${contractNumber(c.number)} staat nog voor je klaar: ${url}`,
  });
  await recordAudit(db, actor, { action: "contract.reminded", entityType: "contract", entityId: id });
  return { emailStatus: mail.status, url: mail.status === "sent" ? null : url };
}

export async function revokeContract(db: Db, actor: ActorContext, id: string, reason: string) {
  const c = await loadContract(db, actor, id);
  if (!["sent", "awaiting_gecko"].includes(c.status)) throw conflict("cannot_revoke", "Alleen een contract dat nog niet volledig is getekend kan worden ingetrokken");
  await db.transaction(async (tx) => {
    await tx.update(contracts).set({ status: "revoked", revokedAt: new Date(), revokedReason: reason.trim() }).where(eq(contracts.id, id));
    await tx.update(contractSigners).set({ tokenHash: null }).where(eq(contractSigners.contractId, id));
    await recordAudit(tx, actor, { action: "contract.revoked", entityType: "contract", entityId: id, metadata: { reason } });
  });
}

// ---------------------------------------------------------------- Publiek: ondertekenen door de wederpartij

async function bySigningToken(db: DbOrTx, token: string) {
  const [s] = await db.select().from(contractSigners).where(eq(contractSigners.tokenHash, sha256(token)));
  if (!s) throw new AppError(404, "link_invalid", "Deze link is niet (meer) geldig. Vraag om een nieuwe link.");
  const [c] = await db.select().from(contracts).where(eq(contracts.id, s.contractId));
  return { s, c: c! };
}

export async function viewForSigner(db: Db, token: string) {
  const { s, c } = await bySigningToken(db, token);
  if (!s.viewedAt) await db.update(contractSigners).set({ viewedAt: new Date() }).where(eq(contractSigners.id, s.id));
  const company = await getCompany(db);
  const expired = s.tokenExpiresAt !== null && s.tokenExpiresAt < new Date();
  return {
    displayNumber: contractNumber(c.number),
    title: c.title,
    kind: c.kind,
    status: c.status,
    signerStatus: s.status,
    signerName: s.name,
    phone: s.phone ? maskPhone(s.phone) : null,
    needsIdCopy: c.kind === "employment",
    canSign: c.status === "sent" && s.status === "pending" && !expired,
    expired,
    blocks: toBlocks(c.finalBody ?? ""),
    documentHash: c.documentHash,
    pdfAvailable: c.status === "signed" && Boolean(c.pdfFileId),
    company: { name: company.name, email: company.email ?? null, phone: company.phone ?? null },
  };
}

function assertSignable(c: ContractRow, s: typeof contractSigners.$inferSelect) {
  if (c.status !== "sent" || s.status !== "pending") throw conflict("cannot_sign", "Dit contract kan niet (meer) worden ondertekend");
  if (s.tokenExpiresAt && s.tokenExpiresAt < new Date()) throw conflict("link_expired", "Deze link is verlopen. Vraag om een nieuwe link.");
}

export async function requestSignCode(db: Db, deps: ContractDeps, token: string) {
  const { s, c } = await bySigningToken(db, token);
  assertSignable(c, s);
  if (!deps.codes || !s.phone) throw badRequest("sms_unavailable", "Codes versturen is (nog) niet ingesteld. Neem contact met ons op.");
  const now = Date.now();
  if (s.codeSentAt && now - s.codeSentAt.getTime() < CODE_COOLDOWN_MS) throw new AppError(429, "code_too_soon", "Wacht een halve minuut voordat je een nieuwe code aanvraagt");
  const windowFresh = s.codeWindowStart && now - s.codeWindowStart.getTime() < 3600_000;
  if (windowFresh && s.codesInWindow >= MAX_CODES_PER_HOUR) throw new AppError(429, "too_many_codes", "Te veel codes aangevraagd. Probeer het over een uur opnieuw.");
  let sent: { code: string | null; channel: string | null };
  try {
    sent = await deps.codes.send(s.phone, `contract-${s.id}-${now}`);
  } catch {
    throw new AppError(502, "code_failed", "De code kon niet worden verstuurd. Probeer het opnieuw.");
  }
  await db
    .update(contractSigners)
    .set({
      codeHash: sent.code === null ? REMOTE : sha256(`${s.id}:${sent.code}`),
      codeSentAt: new Date(now),
      codeAttempts: 0,
      codesInWindow: windowFresh ? s.codesInWindow + 1 : 1,
      codeWindowStart: windowFresh ? s.codeWindowStart : new Date(now),
    })
    .where(eq(contractSigners.id, s.id));
  const channel = sent.channel === "whatsapp" ? "WhatsApp" : "sms";
  return { sentTo: maskPhone(s.phone), channel, expiresInMinutes: CODE_MINUTES };
}

async function checkCode(db: Db, deps: ContractDeps, s: typeof contractSigners.$inferSelect, code: string) {
  if (!s.codeHash || !s.codeSentAt || Date.now() - s.codeSentAt.getTime() > CODE_MINUTES * 60_000) throw badRequest("code_expired", "Vraag eerst een (nieuwe) code aan");
  if (s.codeAttempts >= MAX_ATTEMPTS) throw badRequest("code_locked", "Te veel onjuiste pogingen. Vraag een nieuwe code aan.");
  const clean = code.replace(/\s/g, "");
  const ok = s.codeHash === REMOTE ? Boolean(deps.codes?.check) && (await deps.codes!.check!(s.phone!, clean).catch(() => false)) : s.codeHash === sha256(`${s.id}:${clean}`);
  if (!ok) {
    await db.update(contractSigners).set({ codeAttempts: s.codeAttempts + 1 }).where(eq(contractSigners.id, s.id));
    throw badRequest("invalid_code", "Code onjuist");
  }
}

const dataUrlBase64 = (v: string) => v.replace(/^data:[^;]+;base64,/, "");

async function saveIdCopy(db: DbOrTx, config: Config, signerId: string, dataUrl: string) {
  const data = Buffer.from(dataUrlBase64(dataUrl), "base64");
  if (!data.length || data.length > MAX_FILE_BYTES) throw badRequest("file_size", "ID-kopie is leeg of te groot (max 8 MB)");
  const type = sniff(data);
  if (!type) throw badRequest("file_type", "ID-kopie: alleen JPG, PNG, WebP of PDF");
  const [f] = await db
    .insert(files)
    .values({ ownerType: "contract_id_copy", ownerId: signerId, filename: `id-kopie.${type.split("/")[1]}`, contentType: type, sizeBytes: data.length, storage: "db-encrypted", data: encryptBytes(data, config.ENCRYPTION_KEY) })
    .returning({ id: files.id });
  return f!.id;
}

export async function signAsCounterparty(
  db: Db,
  deps: ContractDeps,
  token: string,
  input: { code: string; signature: string; agree: boolean; idCopy?: string | null },
  meta: { ip?: string; userAgent?: string },
) {
  if (!input.agree) throw badRequest("agree_required", "Bevestig dat je het contract hebt gelezen en ermee akkoord gaat");
  const { s, c } = await bySigningToken(db, token);
  assertSignable(c, s);
  if (c.kind === "employment" && !input.idCopy) throw badRequest("id_copy_required", "Voeg een kopie van je identiteitsbewijs toe");
  await checkCode(db, deps, s, input.code);
  const signedAt = new Date();
  const sig = await saveFile(db, { ownerType: "contract_signature", ownerId: s.id, filename: "handtekening.png", dataBase64: dataUrlBase64(input.signature), createdBy: null });
  const idCopyFileId = input.idCopy ? await saveIdCopy(db, deps.config, s.id, input.idCopy) : null;
  const evidence = {
    method: "Link per e-mail + code per telefoon + getekende handtekening",
    email: s.email,
    phone: maskPhone(s.phone!),
    codeChannel: s.codeHash === REMOTE ? "Bird Verify" : "sms",
    codeSentAt: s.codeSentAt?.toISOString() ?? null,
    signedAt: signedAt.toISOString(),
    ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 500) ?? null,
    documentHash: c.documentHash,
    idCopy: Boolean(idCopyFileId),
  };
  await db.transaction(async (tx) => {
    await tx.update(contractSigners).set({ status: "signed", signedAt, signatureFileId: sig.id, idCopyFileId, evidence, codeHash: null }).where(eq(contractSigners.id, s.id));
    await tx.update(contracts).set({ status: "awaiting_gecko" }).where(eq(contracts.id, c.id));
    await recordAudit(tx, { userId: null, organizationId: null, permissions: new Set(), ip: meta.ip }, { action: "contract.signed_counterparty", entityType: "contract", entityId: c.id, metadata: { signer: s.name } });
  });
  // Gecko-ondertekenaar laten weten dat hij aan de beurt is.
  const [g] = await db.select().from(contractSigners).where(and(eq(contractSigners.contractId, c.id), eq(contractSigners.role, "gecko")));
  if (g?.email) {
    const company = await getCompany(db);
    const url = `${deps.config.APP_BASE_URL.replace(/\/$/, "")}/contracten/${c.id}`;
    await sendEmail(db, deps.transport, {
      to: g.email,
      subject: `${c.counterpartyName} heeft ${contractNumber(c.number)} getekend; jouw handtekening`,
      template: "contract.your_turn",
      related: { type: "contract", id: c.id },
      fromName: null,
      html: layout(company, `<p>${escapeHtml(s.name)} heeft de ${escapeHtml(c.title.toLowerCase())} (${contractNumber(c.number)}) ondertekend. Nu jij nog.</p>${button(url, "Openen en ondertekenen")}`),
      text: `${s.name} heeft ${contractNumber(c.number)} ondertekend. Ondertekenen: ${url}`,
    });
  }
  return { status: "awaiting_gecko" as const };
}

export async function declineAsCounterparty(db: Db, deps: ContractDeps, token: string, reason: string, meta: { ip?: string }) {
  const { s, c } = await bySigningToken(db, token);
  assertSignable(c, s);
  await db.transaction(async (tx) => {
    await tx.update(contractSigners).set({ status: "declined", declinedReason: reason.trim(), tokenHash: null }).where(eq(contractSigners.id, s.id));
    await tx.update(contracts).set({ status: "declined", declinedReason: reason.trim() }).where(eq(contracts.id, c.id));
    await recordAudit(tx, { userId: null, organizationId: null, permissions: new Set(), ip: meta.ip }, { action: "contract.declined", entityType: "contract", entityId: c.id, metadata: { reason } });
  });
  const [g] = await db.select().from(contractSigners).where(and(eq(contractSigners.contractId, c.id), eq(contractSigners.role, "gecko")));
  if (g?.email) {
    const company = await getCompany(db);
    await sendEmail(db, deps.transport, {
      to: g.email,
      subject: `${c.counterpartyName} heeft ${contractNumber(c.number)} geweigerd`,
      template: "contract.declined",
      related: { type: "contract", id: c.id },
      fromName: null,
      html: layout(company, `<p>${escapeHtml(s.name)} heeft de ${escapeHtml(c.title.toLowerCase())} (${contractNumber(c.number)}) niet ondertekend.</p><p>Reden: ${escapeHtml(reason)}</p>`),
      text: `${s.name} heeft ${contractNumber(c.number)} geweigerd. Reden: ${reason}`,
    });
  }
}

export async function pdfForSigner(db: Db, token: string) {
  const { c } = await bySigningToken(db, token);
  if (c.status !== "signed" || !c.pdfFileId) throw notFound("Getekend contract");
  return loadFile(db, c.pdfFileId);
}

// ---------------------------------------------------------------- Gecko tekent; afronden

export async function signAsGecko(db: Db, deps: ContractDeps, actor: ActorContext, id: string, input: { signature: string }, meta: { ip?: string; userAgent?: string }) {
  const c = await loadContract(db, actor, id);
  if (c.status !== "awaiting_gecko") throw conflict("cannot_sign", c.status === "sent" ? "Eerst tekent de wederpartij" : "Dit contract kan niet (meer) worden ondertekend");
  if (actor.impersonatorUserId) throw forbidden("impersonation_not_allowed", "Ondertekenen kan alleen de ondertekenaar zelf");
  const [g] = await db.select().from(contractSigners).where(and(eq(contractSigners.contractId, id), eq(contractSigners.role, "gecko")));
  if (!g || g.userId !== actor.userId || !actor.permissions.has("contracts.sign")) throw forbidden("not_signer", `Dit contract wordt namens Gecko getekend door ${g?.name ?? "een ander"}`);
  const signedAt = new Date();
  const sig = await saveFile(db, { ownerType: "contract_signature", ownerId: g.id, filename: "handtekening.png", dataBase64: dataUrlBase64(input.signature), createdBy: actor.userId });
  const evidence = {
    method: "Ingelogd in het CRM (wachtwoord + tweestapsverificatie) + getekende handtekening",
    email: g.email,
    signedAt: signedAt.toISOString(),
    ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 500) ?? null,
    documentHash: c.documentHash,
  };
  await db.update(contractSigners).set({ status: "signed", signedAt, signatureFileId: sig.id, evidence }).where(eq(contractSigners.id, g.id));
  await finalize(db, deps, actor, id);
  return getContract(db, actor, id);
}

/** Beide hebben getekend: pdf maken en verzegelen (hash), beide partijen een downloadlink sturen. */
async function finalize(db: Db, deps: ContractDeps, actor: ActorContext, id: string) {
  const [c] = await db.select().from(contracts).where(eq(contracts.id, id));
  const signers = await db.select().from(contractSigners).where(eq(contractSigners.contractId, id)).orderBy(asc(contractSigners.position));
  const company = await getCompany(db);
  const pdfSigners: PdfSigner[] = [];
  for (const s of signers) {
    const png = s.signatureFileId ? (await loadFile(db, s.signatureFileId)).data : null;
    pdfSigners.push({
      role: s.role as PdfSigner["role"],
      name: s.name,
      roleLabel: s.role === "gecko" ? `Namens ${company.name}` : c!.kind === "employment" ? "Werknemer" : `Namens ${c!.counterpartyName}`,
      signedAt: s.signedAt!,
      signaturePng: png,
      evidence: (s.evidence ?? {}) as Record<string, unknown>,
    });
  }
  const pdf = await contractPdf({ title: c!.title, number: contractNumber(c!.number), companyName: company.name, body: c!.finalBody!, documentHash: c!.documentHash!, sentAt: c!.sentAt!, signers: pdfSigners });
  const saved = await saveFile(db, { ownerType: "contract", ownerId: id, filename: `${contractNumber(c!.number)} ${c!.title}.pdf`, dataBase64: pdf.toString("base64"), createdBy: actor.userId });
  const pdfHash = sha256(pdf.toString("base64"));
  // Downloadlink voor de wederpartij: een jaar geldig.
  const token = randomToken();
  await db.transaction(async (tx) => {
    await tx.update(contracts).set({ status: "signed", signedAt: new Date(), pdfFileId: saved.id, pdfHash }).where(eq(contracts.id, id));
    await tx
      .update(contractSigners)
      .set({ tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + 365 * 86_400_000) })
      .where(and(eq(contractSigners.contractId, id), eq(contractSigners.role, "counterparty")));
    await recordAudit(tx, actor, { action: "contract.signed", entityType: "contract", entityId: id, metadata: { pdfHash } });
  });
  const cp = signers.find((s) => s.role === "counterparty")!;
  const url = linkUrl(deps.config, token);
  await sendEmail(db, deps.transport, {
    to: cp.email,
    subject: `Getekend: ${c!.title.toLowerCase()} ${contractNumber(c!.number)}`,
    template: "contract.completed",
    related: { type: "contract", id },
    fromName: null,
    html: layout(
      company,
      `<p>Beste ${escapeHtml(cp.name.split(/\s+/)[0] ?? "")},</p><p>De ${escapeHtml(c!.title.toLowerCase())} (${contractNumber(c!.number)}) is door beide partijen ondertekend. Download het getekende contract en bewaar het goed.</p>${button(url, "Getekend contract downloaden")}<p style="font-size:12px;color:#5f6b62">Documenthash: ${escapeHtml(c!.documentHash ?? "")}</p>`,
    ),
    text: `De ${c!.title.toLowerCase()} (${contractNumber(c!.number)}) is door beide partijen ondertekend. Downloaden: ${url}`,
  });
}

export async function contractPdfFile(db: DbOrTx, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  if (!c.pdfFileId) throw notFound("Getekend contract");
  return loadFile(db, c.pdfFileId);
}

export async function idCopyFile(db: DbOrTx, config: Config, actor: ActorContext, id: string) {
  const c = await loadContract(db, actor, id);
  if (!actor.permissions.has("contracts.hr")) throw forbidden("missing_permission", "Recht ontbreekt: contracts.hr");
  const [s] = await db.select().from(contractSigners).where(and(eq(contractSigners.contractId, c.id), eq(contractSigners.role, "counterparty")));
  if (!s?.idCopyFileId) throw notFound("ID-kopie");
  const f = await loadFile(db, s.idCopyFileId);
  await recordAudit(db, actor, { action: "contract.id_copy_viewed", entityType: "contract", entityId: c.id });
  return { ...f, data: decryptBytes(f.data!, config.ENCRYPTION_KEY) };
}

// ---------------------------------------------------------------- Koppelingen

/** B90: CRM-account voor een nieuwe medewerker, pas na een volledig getekende arbeidsovereenkomst. */
export async function createAccountFromContract(db: Db, deps: ContractDeps, actor: ActorContext, id: string, input: { roleIds: string[] }) {
  const c = await loadContract(db, actor, id);
  if (c.kind !== "employment") throw badRequest("not_employment", "Alleen bij een arbeidsovereenkomst");
  if (c.status !== "signed") throw conflict("not_signed", "Een account kan pas worden aangemaakt als het contract door beide partijen is getekend");
  if (c.userId) throw conflict("has_account", "Er is al een account gekoppeld");
  const [gecko] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.type, "gecko")).limit(1);
  const created = await createUser(db, actor, {
    organizationId: gecko!.id,
    email: c.signerEmail,
    name: c.signerName,
    password: randomBytes(32).toString("base64url"),
    mustChangePassword: false,
    mfaRequired: true,
    roleIds: input.roleIds,
  });
  await db.update(contracts).set({ userId: created.id }).where(eq(contracts.id, id));
  const invite = await sendInvite(db, deps.transport, deps.config.APP_BASE_URL, actor, created.id);
  await recordAudit(db, actor, { action: "contract.account_created", entityType: "contract", entityId: id, metadata: { userId: created.id } });
  return { userId: created.id, invite };
}

/**
 * B90: een installatiepartner kan pas klussen krijgen als de samenwerkings- én de verwerkersovereenkomst
 * zijn getekend. Bestaande partners hebben een overgangstermijn (PARTNER_GRACE). Uit in testmodus.
 */
export async function partnersWithoutContracts(db: DbOrTx, partnerIds: string[]) {
  if (!partnerIds.length) return new Set<string>();
  if (!(await getSetting(db, "contracts.required_for_planning")) || (await getSetting(db, "test.mode"))) return new Set<string>();
  const signed = await db
    .select({ org: contracts.organizationId, kind: contracts.kind })
    .from(contracts)
    .where(and(inArray(contracts.organizationId, partnerIds), eq(contracts.status, "signed"), inArray(contracts.kind, ["installer", "dpa"])));
  const orgs = await db.select({ id: organizations.id, createdAt: organizations.createdAt }).from(organizations).where(inArray(organizations.id, partnerIds));
  const inGrace = (id: string) => {
    const o = orgs.find((x) => x.id === id);
    return Boolean(o && o.createdAt < PARTNER_GRACE.createdBefore && todayIso() <= PARTNER_GRACE.until);
  };
  return new Set(partnerIds.filter((pid) => !inGrace(pid) && !(signed.some((r) => r.org === pid && r.kind === "installer") && signed.some((r) => r.org === pid && r.kind === "dpa"))));
}

/** Contractstatus per organisatie (voor de organisatiekaart en de partnerlijst). */
export async function partnerContractStatus(db: DbOrTx, orgId: string) {
  const rows = await db.select({ kind: contracts.kind, status: contracts.status }).from(contracts).where(and(eq(contracts.organizationId, orgId), inArray(contracts.kind, ["installer", "dpa"])));
  const has = (k: string) => rows.some((r) => r.kind === k && r.status === "signed");
  const blocked = (await partnersWithoutContracts(db, [orgId])).has(orgId);
  return { installer: has("installer"), dpa: has("dpa"), canBePlanned: !blocked, graceUntil: PARTNER_GRACE.until };
}

/** Wie heeft het recht contracts.sign (voor de keuze in het scherm). Beheerders hebben alle rechten. */
export async function signersAvailable(db: DbOrTx) {
  const rows = await db
    .selectDistinct({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(rolePermissions, and(eq(rolePermissions.roleId, roles.id), eq(rolePermissions.permission, "contracts.sign")))
    .where(and(eq(users.isActive, true), sql`(${roles.key} = ${ADMIN_ROLE_KEY} or ${rolePermissions.permission} is not null)`));
  return rows;
}

/** Verlopen links opruimen is niet nodig (token blijft ongeldig); verlopen concepten na 180 dagen weg. */
export async function purgeOldDrafts(db: DbOrTx) {
  await db.delete(contracts).where(and(eq(contracts.status, "draft"), lt(contracts.updatedAt, new Date(Date.now() - 180 * 86_400_000)), isNull(contracts.sentAt)));
}
