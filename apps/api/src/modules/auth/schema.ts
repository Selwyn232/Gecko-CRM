import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { id, timestamps } from "../../db/columns.js";
import { advisors, organizations } from "../organizations/schema.js";

export const users = pgTable(
  "users",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    /** Altijd opgeslagen in kleine letters. E-mail of gebruikersnaam (minstens één) is de inlognaam. */
    email: text("email"),
    username: text("username"),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /** Versleuteld met ENCRYPTION_KEY. Gevuld zodra 2FA-instelling start; actief vanaf totpEnabledAt. */
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** Laatst gebruikte TOTP-stap; voorkomt dat één code twee keer werkt. */
    totpLastStep: integer("totp_last_step"),
    /** 2FA via sms (alternatief voor de app, alleen met recht mfa.sms): bevestigd mobiel nummer (+31…). */
    smsPhone: text("sms_phone"),
    smsEnabledAt: timestamp("sms_enabled_at", { withTimezone: true }),
    /** Gezet zodra de gebruiker een passkey (Face ID, Touch ID, vingerafdruk, Windows Hello) heeft. */
    passkeyEnabledAt: timestamp("passkey_enabled_at", { withTimezone: true }),
    /** Of 2FA verplicht is voor deze gebruiker. Standaard ja; uitzonderingen zijn een bewuste keuze van een beheerder. */
    mfaRequired: boolean("mfa_required").notNull().default(true),
    /** Gebruiker moet eerst een eigen wachtwoord kiezen voordat het systeem bruikbaar is. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** Klantspecialist (B81): maximum aantal lopende klanten; leeg = geen maximum. */
    maxCustomers: integer("max_customers"),
    /** Klantspecialist: krijgt automatisch nieuwe klanten (uit bij afwezigheid of vol). */
    acceptsNewCustomers: boolean("accepts_new_customers").notNull().default(true),
    /** Pasfoto (klein JPEG/PNG, als data-URL), getoond aan klanten in het welkomstbericht. */
    photoDataUrl: text("photo_data_url"),
    /** Gecko-avatar (B92): getekende versie van de profielfoto, JPEG als data-URL. Leeg na een nieuwe selfie. */
    avatarDataUrl: text("avatar_data_url"),
    /** Monteur van een installatiepartner: krijgt klussen, eigen beschikbaarheid in 2-uursblokken (B87). */
    isTechnician: boolean("is_technician").notNull().default(false),
    /** Gebruiker van een verkooppartner die één adviseur is: ziet dan alleen de eigen offertes. */
    advisorId: uuid("advisor_id").references(() => advisors.id),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(sql`lower(${t.email})`),
    uniqueIndex("users_username_unique").on(sql`lower(${t.username})`),
    check("users_login_present", sql`${t.email} IS NOT NULL OR ${t.username} IS NOT NULL`),
    index("users_organization_idx").on(t.organizationId),
  ],
);

export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Alleen de hash van het token staat in de database; een gelekte database levert geen sessies op. */
    tokenHash: text("token_hash").notNull().unique(),
    mfaVerified: boolean("mfa_verified").notNull().default(false),
    /** Gevuld als een beheerder via "Inloggen als" in dit account kijkt. */
    impersonatorUserId: uuid("impersonator_user_id").references(() => users.id),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Rollen zijn door beheerders in te stellen. Rechten zelf staan vast in code (zie permissions.ts). */
export const roles = pgTable("roles", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  /** Systeemrollen (zoals beheerder) kunnen niet worden verwijderd. */
  isSystem: boolean("is_system").notNull().default(false),
  ...timestamps(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] }), index("user_roles_role_idx").on(t.roleId)],
);

export type User = typeof users.$inferSelect;
export type Role = typeof roles.$inferSelect;

/**
 * API-sleutels voor koppelingen (bv. Greenteam). Een sleutel hoort bij een gebruiker en heeft precies diens rechten;
 * gebruik daarom een aparte koppelgebruiker. Alleen de hash wordt bewaard; de sleutel is één keer zichtbaar.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    /** Eerste tekens van de sleutel, om hem te herkennen. */
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("api_keys_user_idx").on(t.userId)],
);

/**
 * Uitnodiging om een account te activeren (zelf wachtwoord instellen), bv. voor een nieuwe installatiepartner.
 * Alleen de hash van het token wordt bewaard; eenmalig te gebruiken en 7 dagen geldig.
 */
export const accountInvites = pgTable(
  "account_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** "invite" (account activeren, 7 dagen) of "reset" (wachtwoord vergeten, 1 uur). */
    purpose: text("purpose").notNull().default("invite"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("account_invites_user_idx").on(t.userId)],
);

/**
 * Verstuurde sms-codes voor 2FA. Alleen de hash wordt bewaard; een code is 5 minuten geldig,
 * eenmalig, en na 5 foute pogingen ongeldig. `purpose`: "setup" (nummer bevestigen) of "login".
 */
export const smsCodes = pgTable(
  "sms_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: text("purpose").notNull(),
    phone: text("phone").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sms_codes_user_idx").on(t.userId, t.createdAt)],
);

/**
 * Passkeys (WebAuthn): inloggen met Face ID, Touch ID, vingerafdruk of Windows Hello.
 * Het CRM bewaart alleen de publieke sleutel; de privésleutel blijft op het toestel (of in iCloud-/Google-sleutelhanger).
 */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Credential-id (base64url), zoals de browser hem meestuurt. */
    credentialId: text("credential_id").notNull().unique(),
    /** Publieke sleutel (COSE, base64url). */
    publicKey: text("public_key").notNull(),
    /** Teller van het toestel, tegen het hergebruiken van een oud antwoord. */
    counter: integer("counter").notNull().default(0),
    transports: jsonb("transports").$type<string[]>(),
    /** "singleDevice" of "multiDevice" (gesynchroniseerd via iCloud/Google). */
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull().default(false),
    /** Naam die de gebruiker herkent, bv. "iPhone van Selwyn". */
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);

/** Eenmalige uitdaging voor registreren of inloggen met een passkey (2 minuten geldig). */
export const webauthnChallenges = pgTable("webauthn_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Null bij inloggen zonder wachtwoord (de gebruiker is dan nog onbekend). */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  /** "register", "login" (zonder wachtwoord) of "verify" (2FA-stap na wachtwoord). */
  purpose: text("purpose").notNull(),
  challenge: text("challenge").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
