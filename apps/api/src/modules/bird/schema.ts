import { index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { id } from "../../db/columns.js";

/**
 * Uitkomst van een Bird Lookup (telefoonnummer of e-mailadres), 30 dagen bewaard zodat hetzelfde adres
 * niet opnieuw wordt betaald. Het adres zelf staat er niet in, alleen een hash.
 */
export const contactLookups = pgTable(
  "contact_lookups",
  {
    id: id(),
    /** phone | email */
    kind: text("kind").notNull(),
    valueHash: text("value_hash").notNull(),
    result: jsonb("result").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contact_lookups_kind_hash_uq").on(t.kind, t.valueHash), index("contact_lookups_created_idx").on(t.createdAt)],
);
