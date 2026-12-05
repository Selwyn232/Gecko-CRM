import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySmsTransport } from "../src/modules/auth/sms.js";
import { contractSigners, contractTemplates } from "../src/modules/contracts/schema.js";
import { partnersWithoutContracts } from "../src/modules/contracts/service.js";
import { DEFAULT_TEMPLATES, fillTemplate, toBlocks } from "../src/modules/contracts/templates.js";
import { MemoryTransport } from "../src/modules/email/transport.js";
import { organizations } from "../src/modules/organizations/schema.js";
import { appSettings } from "../src/modules/settings/schema.js";
import { adminSession, createTestContext, loginWithMfa, makeUser, partnerPayload, type TestContext } from "./helpers.js";

const sms = new MemorySmsTransport();
const mail = new MemoryTransport();
let ctx: TestContext;
let admin: Record<string, string>;

/** 1×1 PNG als handtekening. */
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const lastCode = () => /(\d{6})/.exec(sms.sent.at(-1)!.text)![1]!;
const tokenFromMail = () => /\/contract\/([A-Za-z0-9_-]+)/.exec(mail.sent.filter((m) => m.text.includes("/contract/")).at(-1)!.text)![1]!;
const inject = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api${url}`, headers, payload: payload as object });

const ageCodes = () => ctx.db.update(contractSigners).set({ codeSentAt: new Date(Date.now() - 31_000) });

async function newPartner(name: string) {
  const r = await inject("POST", "/organizations", admin, await partnerPayload(ctx.db, name));
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
}

beforeAll(async () => {
  ctx = await createTestContext({ smsTransport: sms, emailTransport: mail });
  admin = (await adminSession(ctx)).headers;
});
afterAll(() => ctx.close());

describe("sjablonen", () => {
  it("vier voorbeeldsjablonen, duidelijk gemarkeerd als voorbeeld", async () => {
    const r = await inject("GET", "/contracts/templates", admin);
    expect(r.statusCode, r.body).toBe(200);
    const kinds = r.json().map((t: { kind: string }) => t.kind);
    expect(kinds).toEqual(["employment", "supplier", "installer", "dpa"]);
    for (const t of r.json()) expect(t.current.body).toMatch(/VOORBEELDTEKST/);
  });

  it("invullen: velden, voorwaardelijke blokken en ontbrekende waarden", () => {
    const text = fillTemplate("employment", DEFAULT_TEMPLATES.employment, { partij_naam: "Jan Jansen", contractsoort: "onbepaalde tijd", concurrentiebeding: "nee" });
    expect(text).toContain("Jan Jansen");
    expect(text).toContain("[…]");
    expect(text).not.toMatch(/\[\[/);
    expect(toBlocks(text)[0]).toMatchObject({ type: "title" });
  });

  it("nieuwe versie; onbekend invulveld wordt geweigerd", async () => {
    const bad = await inject("POST", "/contracts/templates/supplier", admin, { name: "Inkoop v2", body: "# Inkoop\n\nVoor {leverancier_bestaat_niet}." });
    expect(bad.json().error.code).toBe("unknown_fields");
    const ok = await inject("POST", "/contracts/templates/supplier", admin, { name: "Inkoop v2", body: `${DEFAULT_TEMPLATES.supplier}\n\nExtra artikel.` });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().version).toBe(2);
    const rows = await ctx.db.select().from(contractTemplates).where(eq(contractTemplates.kind, "supplier"));
    expect(rows).toHaveLength(2);
  });
});

describe("ondertekenen: samenwerkingsovereenkomst installatiepartner", () => {
  let id: string;
  let token: string;
  let orgId: string;

  it("opstellen, ontbrekende velden, versturen", async () => {
    orgId = await newPartner("Zon & Co Installaties");
    const c = await inject("POST", "/contracts", admin, {
      kind: "installer",
      organizationId: orgId,
      signerName: "Piet de Vries",
      signerEmail: "piet@zonenco.nl",
      signerPhone: "06 11122233",
      signerRole: "directeur",
    });
    expect(c.statusCode, c.body).toBe(201);
    id = c.json().id;
    expect(c.json()).toMatchObject({ status: "draft", counterpartyName: "Zon & Co Installaties", displayNumber: "C-00001" });

    // Zonder de verplichte velden kan het niet weg
    const missing = c.json().missing as string[];
    if (missing.length) {
      expect((await inject("POST", `/contracts/${id}/send`, admin)).json().error.code).toBe("missing_fields");
      const values: Record<string, string> = {};
      for (const f of c.json().fields as { key: string; required?: boolean; type: string; options?: string[] }[]) {
        if (!f.required) continue;
        values[f.key] = f.type === "date" ? "2027-01-01" : f.type === "number" || f.type === "money" ? "30" : f.options?.[0] ?? "Testwaarde";
      }
      const upd = await inject("PATCH", `/contracts/${id}`, admin, { values });
      expect(upd.statusCode, upd.body).toBe(200);
      expect(upd.json().missing).toEqual([]);
    }

    const sent = await inject("POST", `/contracts/${id}/send`, admin);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(mail.sent.at(-1)!.to).toBe("piet@zonenco.nl");
    token = tokenFromMail();

    const view = await inject("GET", `/contracts/${id}`, admin);
    expect(view.json()).toMatchObject({ status: "sent" });
    expect(view.json().documentHash).toMatch(/^[0-9a-f]{64}$/);
    // Verstuurd = niet meer te wijzigen
    expect((await inject("PATCH", `/contracts/${id}`, admin, { signerName: "Ander" })).json().error.code).toBe("not_draft");
  });

  it("wederpartij: bekijken, code, ondertekenen", async () => {
    const view = await inject("GET", `/public/contracts/${token}`);
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json()).toMatchObject({ canSign: true, signerName: "Piet de Vries", phone: "06 ••••• 233", needsIdCopy: false });
    expect(view.json().blocks.some((b: { text: string }) => b.text.includes("Zon & Co Installaties"))).toBe(true);

    // Zonder code geen handtekening
    expect((await inject("POST", `/public/contracts/${token}/sign`, {}, { code: "123456", signature: PNG, agree: true })).json().error.code).toBe("code_expired");
    const code = await inject("POST", `/public/contracts/${token}/code`);
    expect(code.statusCode, code.body).toBe(200);
    expect(sms.sent.at(-1)!.to).toBe("+31611122233");
    // Te snel opnieuw
    expect((await inject("POST", `/public/contracts/${token}/code`)).statusCode).toBe(429);

    const wrong = lastCode() === "000000" ? "111111" : "000000";
    expect((await inject("POST", `/public/contracts/${token}/sign`, {}, { code: wrong, signature: PNG, agree: true })).json().error.code).toBe("invalid_code");
    expect((await inject("POST", `/public/contracts/${token}/sign`, {}, { code: lastCode(), signature: PNG, agree: false })).json().error.code).toBe("agree_required");
    const signed = await inject("POST", `/public/contracts/${token}/sign`, {}, { code: lastCode(), signature: PNG, agree: true });
    expect(signed.statusCode, signed.body).toBe(200);
    expect(signed.json().status).toBe("awaiting_gecko");
    // Gecko-ondertekenaar krijgt een seintje
    expect(mail.sent.at(-1)!.subject).toMatch(/jouw handtekening/);
    // Tweede keer kan niet
    expect((await inject("POST", `/public/contracts/${token}/code`)).json().error.code).toBe("cannot_sign");
  });

  it("partner nog niet in te plannen; Gecko tekent, pdf, dan wel", async () => {
    await ctx.db.update(appSettings).set({ value: true }).where(eq(appSettings.key, "contracts.required_for_planning"));
    // Nieuwe partner (na de overgangsdatum aangemaakt) zonder contracten valt eruit
    await ctx.db.update(organizations).set({ createdAt: new Date("2027-02-01T00:00:00Z") }).where(eq(organizations.id, orgId));
    expect((await partnersWithoutContracts(ctx.db, [orgId])).has(orgId)).toBe(true);

    const other = await makeUser(ctx.db, ["beheerder"]);
    const otherHeaders = (await loginWithMfa(ctx.app, other.email)).headers;
    expect((await inject("POST", `/contracts/${id}/sign`, otherHeaders, { signature: PNG })).json().error.code).toBe("not_signer");

    const done = await inject("POST", `/contracts/${id}/sign`, admin, { signature: PNG });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ status: "signed" });
    expect(done.json().signers.map((s: { status: string }) => s.status)).toEqual(["signed", "signed"]);
    expect(mail.sent.at(-1)!.to).toBe("piet@zonenco.nl");
    expect(mail.sent.at(-1)!.subject).toMatch(/Getekend/);

    const pdf = await inject("GET", `/contracts/${id}/pdf`, admin);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    // De wederpartij kan het getekende contract downloaden via de link in de mail
    const pub = await inject("GET", `/public/contracts/${tokenFromMail()}/pdf`);
    expect(pub.statusCode).toBe(200);
    // Oude ondertekenlink werkt niet meer
    expect((await inject("GET", `/public/contracts/${token}`)).statusCode).toBe(404);

    // Alleen de samenwerkingsovereenkomst: nog steeds niet inplannen (verwerkersovereenkomst ontbreekt)
    expect((await partnersWithoutContracts(ctx.db, [orgId])).has(orgId)).toBe(true);
    const status = await inject("GET", `/organizations/${orgId}/contract-status`, admin);
    expect(status.json()).toMatchObject({ installer: true, dpa: false, canBePlanned: false });
    await ctx.db.update(appSettings).set({ value: false }).where(eq(appSettings.key, "contracts.required_for_planning"));
  });

  it("bestaande partner valt in de overgangstermijn", async () => {
    await ctx.db.update(appSettings).set({ value: true }).where(eq(appSettings.key, "contracts.required_for_planning"));
    const old = await newPartner("Oude Partner");
    await ctx.db.update(organizations).set({ createdAt: new Date("2026-06-01T00:00:00Z") }).where(eq(organizations.id, old));
    const blocked = await partnersWithoutContracts(ctx.db, [old]);
    // Tot en met 5 januari 2027 nog in te plannen
    expect(blocked.has(old)).toBe(new Date().toISOString().slice(0, 10) > "2027-01-05");
    await ctx.db.update(appSettings).set({ value: false }).where(eq(appSettings.key, "contracts.required_for_planning"));
  });

  it("contractbestanden niet via de algemene bestandsroute", async () => {
    const [s] = await ctx.db.select().from(contractSigners).where(eq(contractSigners.contractId, id));
    const r = await inject("GET", `/files/${s!.signatureFileId}`, admin);
    expect(r.statusCode).toBe(404);
  });
});

describe("arbeidsovereenkomst", () => {
  it("alleen met contracts.hr; ID-kopie verplicht en versleuteld; daarna account", async () => {
    // Iemand met alleen contracts.manage ziet arbeidsovereenkomsten niet
    const role = await inject("POST", "/roles", admin, { key: `inkoop_${Date.now()}`, name: "Inkoop", permissions: ["contracts.manage"] });
    expect(role.statusCode, role.body).toBe(201);
    const buyer = await makeUser(ctx.db, [role.json().key]);
    const buyerHeaders = (await loginWithMfa(ctx.app, buyer.email)).headers;

    const c = await inject("POST", "/contracts", admin, {
      kind: "employment",
      signerName: "Sanne Bakker",
      signerEmail: "sanne@example.nl",
      signerPhone: "0612345678",
      values: {
        functie: "Klantspecialist",
        startdatum: "2027-02-01",
        contractsoort: "bepaalde tijd",
        einddatum: "2028-01-31",
        uren_per_week: "32",
        salaris_bruto_maand: "3200",
        adres: "Dorpsstraat 1, 2000 AA Haarlem",
        geboortedatum: "1995-05-05",
      },
    });
    expect(c.statusCode, c.body).toBe(201);
    const id = c.json().id as string;
    expect((await inject("POST", "/contracts", buyerHeaders, { kind: "employment", signerName: "X Y", signerEmail: "x@y.nl", signerPhone: "0612345678" })).statusCode).toBe(403);
    expect((await inject("GET", `/contracts/${id}`, buyerHeaders)).statusCode).toBe(403);
    expect((await inject("GET", "/contracts", buyerHeaders)).json().some((r: { id: string }) => r.id === id)).toBe(false);

    const missing = c.json().missing as string[];
    if (missing.length) {
      const values: Record<string, string> = {};
      for (const f of c.json().fields as { key: string; required?: boolean; type: string; options?: string[] }[]) {
        if (f.required && !(c.json().values[f.key] ?? "")) values[f.key] = f.type === "date" ? "2027-02-01" : f.type === "number" || f.type === "money" ? "1" : f.options?.[0] ?? "Test";
      }
      expect((await inject("PATCH", `/contracts/${id}`, admin, { values })).json().missing).toEqual([]);
    }
    expect((await inject("POST", `/contracts/${id}/send`, admin)).statusCode).toBe(200);
    const token = tokenFromMail();
    await ageCodes();
    await inject("POST", `/public/contracts/${token}/code`);
    expect((await inject("POST", `/public/contracts/${token}/sign`, {}, { code: lastCode(), signature: PNG, agree: true })).json().error.code).toBe("id_copy_required");
    const signed = await inject("POST", `/public/contracts/${token}/sign`, {}, { code: lastCode(), signature: PNG, agree: true, idCopy: PNG });
    expect(signed.statusCode, signed.body).toBe(200);

    // Account pas na volledige ondertekening
    const roles = (await inject("GET", "/roles", admin)).json() as { id: string; key: string }[];
    const kantoor = roles.find((r) => r.key !== "beheerder")!.id;
    expect((await inject("POST", `/contracts/${id}/create-account`, admin, { roleIds: [kantoor] })).json().error.code).toBe("not_signed");
    expect((await inject("POST", `/contracts/${id}/sign`, admin, { signature: PNG })).statusCode).toBe(200);

    const idCopy = await inject("GET", `/contracts/${id}/id-copy`, admin);
    expect(idCopy.statusCode).toBe(200);
    expect(idCopy.headers["content-type"]).toBe("image/png");
    expect(idCopy.rawPayload.subarray(1, 4).toString()).toBe("PNG");

    const acc = await inject("POST", `/contracts/${id}/create-account`, admin, { roleIds: [kantoor] });
    expect(acc.statusCode, acc.body).toBe(200);
    expect((await inject("GET", `/contracts/${id}`, admin)).json().userId).toBe(acc.json().userId);
    expect((await inject("POST", `/contracts/${id}/create-account`, admin, { roleIds: [kantoor] })).json().error.code).toBe("has_account");
  });
});

describe("weigeren en intrekken", () => {
  it("wederpartij weigert; Gecko trekt een ander contract in", async () => {
    const orgId = await newPartner("Weigeraar BV");
    const make = async () => {
      const c = await inject("POST", "/contracts", admin, { kind: "dpa", organizationId: orgId, signerName: "Kees Klaas", signerEmail: "kees@weigeraar.nl", signerPhone: "0699988877" });
      expect(c.statusCode, c.body).toBe(201);
      const id = c.json().id as string;
      const values: Record<string, string> = {};
      for (const f of c.json().fields as { key: string; required?: boolean; type: string; options?: string[] }[]) {
        if (f.required && !(c.json().values[f.key] ?? "")) values[f.key] = f.type === "date" ? "2027-01-01" : f.type === "number" || f.type === "money" ? "1" : f.options?.[0] ?? "Test";
      }
      if (Object.keys(values).length) await inject("PATCH", `/contracts/${id}`, admin, { values });
      expect((await inject("POST", `/contracts/${id}/send`, admin)).statusCode).toBe(200);
      return { id, token: tokenFromMail() };
    };
    const a = await make();
    const dec = await inject("POST", `/public/contracts/${a.token}/decline`, {}, { reason: "Tarieven kloppen niet" });
    expect(dec.statusCode, dec.body).toBe(200);
    expect((await inject("GET", `/contracts/${a.id}`, admin)).json()).toMatchObject({ status: "declined", declinedReason: "Tarieven kloppen niet" });

    const b = await make();
    const rev = await inject("POST", `/contracts/${b.id}/revoke`, admin, { reason: "Verkeerde versie" });
    expect(rev.json().status).toBe("revoked");
    expect((await inject("GET", `/public/contracts/${b.token}`)).statusCode).toBe(404);
  });
});


