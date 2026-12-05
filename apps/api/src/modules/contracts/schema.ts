import { bigint, date, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { id, timestamps } from "../../db/columns.js";
import { users } from "../auth/schema.js";
import { files } from "../files/schema.js";
import { organizations } from "../organizations/schema.js";

/**
 * Contracten (B90, docs/15): eigen module voor opstellen en elektronisch ondertekenen.
 * Soorten: employment (arbeidsovereenkomst), supplier (leverancier/inkoop),
 * installer (samenwerking installatiepartner), dpa (verwerkersovereenkomst).
 */
export const CONTRACT_KINDS = ["employment", "supplier", "installer", "dpa"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

/** Sjabloon per soort, met versies: aanpassen maakt een nieuwe versie; een verstuurd contract houdt zijn eigen tekst. */
export const contractTemplates = pgTable(
  "contract_templates",
  {
    id: id(),
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    name: text("name").notNull(),
    /** Tekst met eenvoudige opmaak (# titel, ## kop, - opsomming) en invulvelden {veld}. */
    body: text("body").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("contract_templates_kind_version_uq").on(t.kind, t.version)],
);

export const contracts = pgTable(
  "contracts",
  {
    id: id(),
    number: bigint("number", { mode: "number" }).notNull().generatedAlwaysAsIdentity().unique(),
    kind: text("kind").notNull(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => contractTemplates.id),
    title: text("title").notNull(),
    /** draft | sent (wacht op wederpartij) | awaiting_gecko | signed | declined | revoked */
    status: text("status").notNull().default("draft"),
    /** Wederpartij: een organisatie (leverancier, installatiepartner) of een (toekomstige) medewerker. */
    organizationId: uuid("organization_id").references(() => organizations.id),
    userId: uuid("user_id").references(() => users.id),
    counterpartyName: text("counterparty_name").notNull(),
    /** Ondertekenaar bij de wederpartij (bij een organisatie: de tekenbevoegde). */
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email").notNull(),
    signerPhone: text("signer_phone").notNull(),
    signerRole: text("signer_role"),
    /** Waarden van de invulvelden. */
    values: jsonb("values").notNull().default({}),
    /** Bij versturen vastgelegd: de definitieve tekst en de hash daarvan (bewijs dat er niets is gewijzigd). */
    finalBody: text("final_body"),
    documentHash: text("document_hash"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    declinedReason: text("declined_reason"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    pdfFileId: uuid("pdf_file_id").references(() => files.id),
    pdfHash: text("pdf_hash"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps(),
  },
  (t) => [index("contracts_org_idx").on(t.organizationId), index("contracts_user_idx").on(t.userId), index("contracts_status_idx").on(t.status, t.kind)],
);

/** Ondertekenaars: eerst de wederpartij (counterparty), dan Gecko (gecko). */
export const contractSigners = pgTable(
  "contract_signers",
  {
    id: id(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    /** Gecko-ondertekenaar: de gebruiker die namens Gecko tekent. */
    userId: uuid("user_id").references(() => users.id),
    /** pending | signed | declined */
    status: text("status").notNull().default("pending"),
    tokenHash: text("token_hash").unique(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /** Verificatiecode: hash (eigen code) of "remote" (Bird Verify). */
    codeHash: text("code_hash"),
    codeSentAt: timestamp("code_sent_at", { withTimezone: true }),
    codeAttempts: integer("code_attempts").notNull().default(0),
    codesInWindow: integer("codes_in_window").notNull().default(0),
    codeWindowStart: timestamp("code_window_start", { withTimezone: true }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signatureFileId: uuid("signature_file_id").references(() => files.id),
    /** Arbeidsovereenkomst: versleutelde ID-kopie. */
    idCopyFileId: uuid("id_copy_file_id").references(() => files.id),
    /** Bewijs: ip, apparaat, kanaal van de code, documenthash op het moment van tekenen. */
    evidence: jsonb("evidence"),
    declinedReason: text("declined_reason"),
    ...timestamps(),
  },
  (t) => [index("contract_signers_contract_idx").on(t.contractId)],
);
