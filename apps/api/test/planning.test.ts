import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todayIso } from "../src/lib/dates.js";
import { productGroups, salesChannels } from "../src/modules/catalog/schema.js";
import { MemoryTransport } from "../src/modules/email/transport.js";
import { processOutbox } from "../src/modules/jobs/outbox.js";
import { users } from "../src/modules/auth/schema.js";
import { appointments } from "../src/modules/planning/schema.js";
import { regionContains } from "../src/modules/planning/service.js";
import { adminSession, createTestContext, loginWithMfa, makeUser, PASSWORD, roleId, type TestContext, partnerPayload } from "./helpers.js";
import { createUser } from "../src/modules/users/service.js";
import { systemActor } from "../src/lib/context.js";

const mail = new MemoryTransport();
let ctx: TestContext;
let h: Record<string, string>;
let groupId: string;
let channelId: string;
let pkgId: string;
let extraId: string;
let regionId: string;
let partnerA: string;
let partnerB: string;
let partnerAHeaders: Record<string, string>;
let partnerBHeaders: Record<string, string>;
let techA: string;
let techB: string;
const ALL = ["08", "10", "12", "14"] as const;

const call = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: unknown, headers = h) =>
  ctx.app.inject({ method, url: `/api${url}`, headers, payload: payload as object });
const flush = async () => {
  for (let i = 0; i < 5; i++) await processOutbox(ctx.db, ctx.app.billing);
};
const addDays = (iso: string, d: number) => {
  const x = new Date(`${iso}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};
// Kleinste geldige JPEG-kop (magic bytes) volstaat voor de typecontrole.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString("base64");

async function partnerUser(orgId: string, username: string) {
  await createUser(ctx.db, systemActor(), {
    organizationId: orgId,
    email: `${username}@test.example`,
    name: username,
    password: PASSWORD,
    roleIds: [await roleId(ctx.db, "installatiepartner")],
    mustChangePassword: false,
    mfaRequired: false,
  });
  // B87: deze partnergebruiker is ook de monteur
  const [u] = await ctx.db.update(users).set({ isTechnician: true }).where(eq(users.email, `${username}@test.example`)).returning();
  // De automatisch aangemaakte partneraccount is geen monteur in deze test (één monteur per partner).
  await ctx.db.update(users).set({ isTechnician: false }).where(eq(users.organizationId, orgId));
  await ctx.db.update(users).set({ isTechnician: true }).where(eq(users.id, u!.id));
  const res = await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${username}@test.example`, password: PASSWORD } });
  return { headers: { authorization: `Bearer ${res.json().token}` }, id: u!.id };
}

/** Getekende offerte → project in de startstatus (B89: geen schouw meer, direct installatie inplannen). */
async function projectReady(lastName: string, postalCode = "1234AB") {
  const c = (await call("POST", "/customers", { lastName, email: `${lastName.toLowerCase()}@example.nl`, property: { street: "Weg", houseNumber: "1", postalCode, city: "Ede" } })).json();
  const q = (await call("POST", "/quotes", { customerId: c.id, propertyId: c.properties[0].id, productGroupId: groupId, salesChannelId: channelId })).json();
  await call("POST", `/quotes/${q.id}/lines`, { productId: pkgId, quantity: 1 });
  await call("POST", `/quotes/${q.id}/send`);
  const projectId = (await call("POST", `/quotes/${q.id}/accept`, { acceptedByName: lastName, method: "email" })).json().projectId as string;
  await flush();
  return projectId;
}
const signedReport = async (appointmentId: string, headers: Record<string, string>, data: object = {}) => {
  const sig = (await call("POST", `/partner/appointments/${appointmentId}/files`, { filename: "handtekening.jpg", dataBase64: JPEG }, headers)).json();
  return call("POST", `/partner/appointments/${appointmentId}/report`, { positive: true, data, customerSignedName: "Klant", customerSignatureFileId: sig.id }, headers);
};
const statusKey = async (projectId: string) => (await call("GET", `/projects/${projectId}`)).json().status.key as string;

beforeAll(async () => {
  ctx = await createTestContext({ emailTransport: mail });
  h = (await adminSession(ctx)).headers;
  groupId = (await ctx.db.select().from(productGroups).where(eq(productGroups.key, "warmtepomp")))[0]!.id;
  await call("PATCH", `/product-groups/${groupId}`, { installationDays: 2 });
  channelId = (await ctx.db.select().from(salesChannels).where(eq(salesChannels.key, "web")))[0]!.id;
  pkgId = (await call("POST", "/products", { code: "WP", name: "Warmtepomp", productGroupId: groupId, type: "package", vatCode: "hoog" })).json().id;
  extraId = (await call("POST", "/products", { code: "MW-GROEP", name: "Extra groep meterkast", productGroupId: groupId, type: "extra_work", vatCode: "hoog" })).json().id;
  await call("POST", `/products/${pkgId}/sales-prices`, { scopeId: channelId, priceCents: 1_000_000, validFrom: todayIso() });
  await call("POST", `/products/${extraId}/sales-prices`, { scopeId: channelId, priceCents: 35_000, validFrom: todayIso() });
  regionId = (await call("POST", "/regions", { name: "Midden", postalRanges: [[1000, 1999]] })).json().id;
  partnerA = (await call("POST", "/organizations", await partnerPayload(ctx.db, "Partner A"))).json().id;
  partnerB = (await call("POST", "/organizations", await partnerPayload(ctx.db, "Partner B"))).json().id;
  const pa = await partnerUser(partnerA, "partner-a");
  const pb = await partnerUser(partnerB, "partner-b");
  partnerAHeaders = pa.headers;
  partnerBHeaders = pb.headers;
  techA = pa.id;
  techB = pb.id;
  // Vandaag en de komende dagen plannen toestaan (anders kan de test geen rapport indienen).
  await call("PUT", "/settings/planning.survey_lead_days", { value: 0 });
  await call("PUT", "/settings/planning.installation_lead_days", { value: 0 });
});
afterAll(async () => ctx.close());

describe("regio's", () => {
  it("postcode valt in een regio op basis van de cijfers", () => {
    expect(regionContains([[1000, 1999]], "1234AB")).toBe(true);
    expect(regionContains([[1000, 1999]], "2000AA")).toBe(false);
    expect(regionContains([[1000, 1099], [3500, 3599]], "3511 AB")).toBe(true);
  });
  it("weigert ongeldige gebieden", async () => {
    expect((await call("POST", "/regions", { name: "Fout", postalRanges: [[2000, 1000]] })).statusCode).toBe(400);
  });
});

describe("planning en partnerportaal", () => {
  it("partner kiest werkgebied en klikt blokken aan; alleen voor zichzelf", async () => {
    const today = todayIso();
    expect((await call("PUT", "/partner/regions", { regionIds: [regionId] }, partnerAHeaders)).statusCode).toBe(200);
    const regs = (await call("GET", "/partner/regions", undefined, partnerAHeaders)).json();
    expect(regs.find((r: { id: string }) => r.id === regionId).selected).toBe(true);
    const changes = [0, 1, 2, 3, 4].flatMap((d) => ALL.map((part) => ({ date: addDays(today, d), part, available: true })));
    expect((await call("PUT", "/partner/availability", { technicianId: techA, changes }, partnerAHeaders)).statusCode).toBe(200);
    // Monteur van een andere partner kan niet
    expect((await call("PUT", "/partner/availability", { technicianId: techB, changes }, partnerAHeaders)).json().error.code).toBe("invalid_technician");
    const mine = (await call("GET", `/partner/availability?from=${today}&to=${addDays(today, 7)}`, undefined, partnerAHeaders)).json();
    expect(mine).toHaveLength(20);
    const other = (await call("GET", `/partner/availability?from=${today}&to=${addDays(today, 7)}`, undefined, partnerBHeaders)).json();
    expect(other).toHaveLength(0);
    // Partner kan niet bij interne routes
    expect((await call("GET", "/appointments", undefined, partnerAHeaders)).statusCode).toBe(403);
    expect((await call("GET", "/customers", undefined, partnerAHeaders)).statusCode).toBe(403);
  });

  it("volledige keten: installatie inplannen → aanbetaling → oplevering met handtekening → eindfactuur (B89: geen schouw)", async () => {
    const projectId = await projectReady("Keten");
    expect(await statusKey(projectId)).toBe("order_getekend");
    const toPlan = (await call("GET", "/planning/to-plan?type=installation")).json();
    expect(toPlan.map((p: { projectId: string }) => p.projectId)).toContain(projectId);
    // Schouwen bestaan niet meer
    expect((await call("GET", `/planning/slots?projectId=${projectId}&type=survey`)).statusCode).toBe(400);
    expect((await call("GET", "/planning/to-plan?type=survey")).json()).toHaveLength(0);

    // Vrije momenten: alleen monteur A (partner A) heeft beschikbaarheid; installatie warmtepomp = 6 uur × 2 dagen
    const slots = (await call("GET", `/planning/slots?projectId=${projectId}&type=installation`)).json();
    expect(slots.slots[0]).toMatchObject({ date: todayIso(), startMinute: 480, time: "08:00–14:00", partnerId: partnerA, technicianId: techA, days: 2 });

    const d3 = addDays(todayIso(), 3);
    const appt = await call("POST", `/projects/${projectId}/appointments`, { type: "installation", date: d3, technicianId: techA, startMinute: 480 });
    expect(appt.statusCode, appt.body).toBe(201);
    expect(appt.json()).toMatchObject({ technicianUserId: techA, startMinute: 480, durationMinutes: 360, days: 2 });
    expect(mail.sent.at(-1)!.subject).toContain("installatie is ingepland");
    expect(mail.sent.at(-1)!.text).toContain("om 08:00 uur");
    // Beide dagen van monteur A zijn nu bezet
    const other = await projectReady("Vol");
    expect((await call("POST", `/projects/${other}/appointments`, { type: "installation", date: d3, technicianId: techA, startMinute: 480 })).json().error.code).toBe("no_capacity");
    const otherSlots = (await call("GET", `/planning/slots?projectId=${other}&type=installation`)).json().slots;
    expect(otherSlots.some((x: { date: string }) => x.date === d3 || x.date === addDays(todayIso(), 4))).toBe(false);
    // Bezet blok kan niet worden uitgezet
    expect((await call("PUT", "/partner/availability", { technicianId: techA, changes: [{ date: d3, part: "08", available: false }] }, partnerAHeaders)).json().error.code).toBe("block_in_use");
    // Installatie moet bij de partner van het project
    await call("PATCH", `/projects/${other}`, { installationPartnerId: partnerA });
    expect((await call("POST", `/projects/${other}/appointments`, { type: "installation", date: addDays(todayIso(), 1), technicianId: techB, startMinute: 480 })).json().error.code).toBe("partner_mismatch");

    // Automatisch: status → installatie ingepland → aanbetalingsfactuur met vervaldatum 2 dagen vóór de installatie
    await flush();
    expect(await statusKey(projectId)).toBe("installatie_ingepland");
    const [deposit] = (await call("GET", `/invoices?projectId=${projectId}`)).json();
    expect(deposit.type).toBe("deposit");
    expect(deposit.dueDate).toBe(addDays(todayIso(), 1));

    // Partner B ziet deze afspraak niet; partner A wel, met de te installeren regels
    expect((await call("GET", `/partner/appointments/${appt.json().id}`, undefined, partnerBHeaders)).statusCode).toBe(404);
    const detail = (await call("GET", `/partner/appointments/${appt.json().id}`, undefined, partnerAHeaders)).json();
    expect(detail.scope[0].code).toBe("WP");
    expect(JSON.stringify(detail)).not.toMatch(/unitPriceCents|priceCents/);

    // Klant betaalt de aanbetaling → automatisch "aanbetaling ontvangen"
    await call("POST", `/invoices/${deposit.id}/payments`, { amountCents: deposit.totalCents, method: "bank_transfer" });
    await flush();
    expect(await statusKey(projectId)).toBe("aanbetaling_ontvangen");

    // Rapport kan pas op de dag zelf
    const id = appt.json().id as string;
    expect((await call("POST", `/partner/appointments/${id}/report`, { positive: true, data: {} }, partnerAHeaders)).json().error.code).toBe("too_early");
    // "Tijd vooruit": de installatie is vandaag
    await ctx.db.update(appointments).set({ date: todayIso() }).where(eq(appointments.id, id));

    // Foto's: alleen echte afbeeldingen; andere partner ziet ze niet
    expect((await call("POST", `/partner/appointments/${id}/files`, { filename: "x.txt", dataBase64: Buffer.from("hallo wereld").toString("base64") }, partnerAHeaders)).json().error.code).toBe("file_type");
    const photo = await call("POST", `/partner/appointments/${id}/files`, { filename: "meterkast.jpg", dataBase64: JPEG }, partnerAHeaders);
    expect(photo.statusCode, photo.body).toBe(201);
    expect((await call("GET", `/files/${photo.json().id}`, undefined, partnerBHeaders)).statusCode).toBe(404);

    // Oplevering zonder handtekening: geweigerd; met handtekening: ingediend
    expect((await call("POST", `/partner/appointments/${id}/report`, { positive: true, data: { serialNumbers: ["SN1"] } }, partnerAHeaders)).json().error.code).toBe("signature_required");
    const rep = await signedReport(id, partnerAHeaders, { serialNumbers: ["SN1"] });
    expect(rep.statusCode, rep.body).toBe(200);
    await flush();
    expect(await statusKey(projectId)).toBe("oplevering_controle");

    const pending = (await call("GET", `/reports?review=pending&projectId=${projectId}`)).json();
    await call("POST", `/reports/${pending[0].id}/review`, { approve: true });
    await flush();
    expect(await statusKey(projectId)).toBe("eindfactuur_open");

    // Eindfactuur: offerte − aanbetaling
    const invoices = (await call("GET", `/invoices?projectId=${projectId}`)).json();
    const final = invoices.find((i: { type: string }) => i.type === "final");
    const detailFinal = (await call("GET", `/invoices/${final.id}`)).json();
    expect(detailFinal.subtotalCents).toBe(1_000_000 - 700_000);
    // Eindfactuur betaald → afgerond
    await call("POST", `/invoices/${final.id}/payments`, { amountCents: detailFinal.totalCents, method: "bank_transfer" });
    await flush();
    expect(await statusKey(projectId)).toBe("afgerond");
  });

  it("afgekeurd rapport moet opnieuw worden ingediend", async () => {
    const projectId = await projectReady("Afkeur");
    await call("PUT", `/planning/partner-regions/${partnerB}`, { regionIds: [regionId] });
    await call("PUT", "/planning/availability", { partnerId: partnerB, technicianId: techB, changes: [0, 1].flatMap((d) => ALL.map((part) => ({ date: addDays(todayIso(), d), part, available: true }))) });
    const a = (await call("POST", `/projects/${projectId}/appointments`, { type: "installation", date: todayIso(), technicianId: techB, startMinute: 480 })).json();
    expect((await signedReport(a.id, partnerBHeaders, { remarks: "kort" })).statusCode).toBe(200);
    const [r] = (await call("GET", `/reports?review=pending&projectId=${projectId}`)).json();
    await call("POST", `/reports/${r.id}/review`, { approve: false, note: "Foto's van de meterkast ontbreken" });
    const again = await signedReport(a.id, partnerBHeaders, { remarks: "met foto's" });
    expect(again.statusCode, again.body).toBe(200);
  });

  it("signaleert onbetaalde aanbetaling bij geplande installatie; no-show geeft €250 boete", async () => {
    const projectId = await projectReady("Signaal");
    await call("PUT", "/planning/availability", { partnerId: partnerB, technicianId: techB, changes: [2, 3].flatMap((d) => ALL.map((part) => ({ date: addDays(todayIso(), d), part, available: true }))) });
    const a = (await call("POST", `/projects/${projectId}/appointments`, { type: "installation", date: addDays(todayIso(), 2), technicianId: techB, startMinute: 480 })).json();
    await flush();
    const listed = (await call("GET", `/appointments?projectId=${projectId}`)).json();
    expect(listed[0].depositUnpaid).toBe(true);
    const [deposit] = (await call("GET", `/invoices?projectId=${projectId}`)).json();
    await call("POST", `/invoices/${deposit.id}/payments`, { amountCents: deposit.totalCents, method: "bank_transfer" });
    expect((await call("GET", `/appointments?projectId=${projectId}`)).json()[0].depositUnpaid).toBe(false);

    await call("POST", `/appointments/${a.id}/cancel`, { reason: "Monteur kwam niet", partnerNoShow: true, notifyCustomer: false });
    const penalties = (await call("GET", `/penalties?partnerId=${partnerB}`)).json();
    expect(penalties).toHaveLength(1);
    expect(penalties[0]).toMatchObject({ amountCents: 25_000, status: "open" });
    // Partner ziet eigen sanctie, andere partner niet
    expect((await call("GET", "/partner/penalties", undefined, partnerBHeaders)).json()).toHaveLength(1);
    expect((await call("GET", "/partner/penalties", undefined, partnerAHeaders)).json()).toHaveLength(0);
    const waived = (await call("POST", `/penalties/${penalties[0].id}/waive`, { reason: "Overmacht: storing" })).json();
    expect(waived.status).toBe("waived");
  });

  it("bezet blok kan niet uit; postcode buiten regio geeft melding", async () => {
    // De installatie uit de keten staat (na "tijd vooruit") vandaag 08:00–14:00 bij monteur A
    const res = await call("PUT", "/partner/availability", { technicianId: techA, changes: [{ date: todayIso(), part: "08", available: false }] }, partnerAHeaders);
    expect(res.json().error?.code, res.body).toBe("block_in_use");
    const outside = await projectReady("Buiten", "9999ZZ");
    // Met de 200 kaartgebieden valt elk adres in een regio; zonder partner in dat gebied volgt een duidelijke melding
    expect((await call("GET", `/planning/slots?projectId=${outside}&type=installation`)).json().message).toContain("werkt in deze regio");
  });
});

describe("klantreis zonder schouw (B82)", () => {
  it("direct installatie inplannen na de aanlooptijd van het kanaal; bij inplannen gaat de aanbetaling eruit", async () => {
    // Eigen klantreis zonder schouw voor dit kanaal + 30 dagen aanlooptijd
    const own = await call("POST", `/journeys/${groupId}/channels/${channelId}`, { template: "no_survey" });
    expect(own.statusCode, own.body).toBe(201);
    const keys = own.json().map((s: { key: string }) => s.key);
    expect(keys).not.toContain("schouw_inplannen");
    expect(keys).not.toContain("schouw_ingepland");
    const planned = own.json().find((s: { key: string }) => s.key === "installatie_ingepland");
    expect(planned).toMatchObject({ invoiceTrigger: "deposit", autoOnEvents: ["installation.scheduled"] });
    expect((await call("PATCH", `/sales-channels/${channelId}`, { installationLeadDays: 30 })).statusCode).toBe(200);
    // Partner A beschikbaar de komende 45 dagen
    const today = todayIso();
    const changes = Array.from({ length: 45 }, (_, d) => ALL.map((part) => ({ date: addDays(today, d), part, available: true }))).flat();
    expect((await call("PUT", "/partner/availability", { technicianId: techA, changes }, partnerAHeaders)).statusCode).toBe(200);

    const c = (await call("POST", "/customers", { lastName: "Zonderschouw", email: "zonder@example.nl", property: { street: "Weg", houseNumber: "9", postalCode: "1234AB", city: "Ede" } })).json();
    const q = (await call("POST", "/quotes", { customerId: c.id, propertyId: c.properties[0].id, productGroupId: groupId, salesChannelId: channelId })).json();
    await call("POST", `/quotes/${q.id}/lines`, { productId: pkgId, quantity: 1 });
    await call("POST", `/quotes/${q.id}/send`);
    const projectId = (await call("POST", `/quotes/${q.id}/accept`, { acceptedByName: "Zonder", method: "email" })).json().projectId as string;
    await flush();
    expect(await statusKey(projectId)).toBe("order_getekend");
    // Staat meteen bij "Installatie inplannen", niet bij de schouw
    expect((await call("GET", "/planning/to-plan?type=installation")).json().some((p: { projectId: string }) => p.projectId === projectId)).toBe(true);
    expect((await call("GET", "/planning/to-plan?type=survey")).json().some((p: { projectId: string }) => p.projectId === projectId)).toBe(false);
    // Geen schouw mogelijk in deze klantreis
    expect((await call("GET", `/planning/slots?projectId=${projectId}&type=survey`)).statusCode).toBe(400);
    const sv = await call("POST", `/projects/${projectId}/appointments`, { type: "survey", date: addDays(today, 1), technicianId: techA, startMinute: 480 });
    expect(sv.statusCode).toBe(400);
    expect(sv.json().error.code).toBe("no_survey_in_journey");
    // Eerste mogelijke installatiedatum = over 30 dagen
    const slots = (await call("GET", `/planning/slots?projectId=${projectId}&type=installation`)).json();
    expect(slots.slots.length).toBeGreaterThan(0);
    expect(slots.slots.every((s: { date: string }) => s.date >= addDays(today, 30))).toBe(true);
    const slot = slots.slots[0];
    const res = await call("POST", `/projects/${projectId}/appointments`, { type: "installation", date: slot.date, technicianId: slot.technicianId, startMinute: slot.startMinute });
    expect(res.statusCode, res.body).toBe(201);
    await flush();
    expect(await statusKey(projectId)).toBe("installatie_ingepland");
    const invs = (await call("GET", `/invoices?projectId=${projectId}`)).json();
    const deposit = invs.find((i: { type: string }) => i.type === "deposit");
    expect(deposit).toBeTruthy();
    expect(deposit.status).toBe("open");
    expect(deposit.dueDate <= slot.date).toBe(true);
    // Aanbetaling betaald → "Installatie ingepland — aanbetaling ontvangen"
    await call("POST", `/invoices/${deposit.id}/payments`, { amountCents: deposit.totalCents, method: "bank_transfer" });
    await flush();
    expect(await statusKey(projectId)).toBe("aanbetaling_ontvangen");
    // Opruimen voor eventuele latere tests: kanaal weer zonder aanlooptijd
    await call("PATCH", `/sales-channels/${channelId}`, { installationLeadDays: null });
  });

  it("zonder geaccepteerde offerte kan niets worden ingepland (B86)", async () => {
    const c = (await call("POST", "/customers", { lastName: "Zonderofferte", email: "zonderofferte@example.nl", property: { street: "Laan", houseNumber: "3", postalCode: "1234AB", city: "Ede" } })).json();
    const pr = await call("POST", "/projects", { customerId: c.id, propertyId: c.properties[0].id, productGroupId: groupId, salesChannelId: channelId });
    expect(pr.statusCode, pr.body).toBe(201);
    const projectId = pr.json().id as string;
    await flush();
    const slots = await call("GET", `/planning/slots?projectId=${projectId}&type=installation`);
    expect(slots.json().error.code).toBe("no_accepted_quote");
    const res = await call("POST", `/projects/${projectId}/appointments`, { type: "installation", date: addDays(todayIso(), 1), technicianId: techA, startMinute: 480 });
    expect(res.json().error.code).toBe("no_accepted_quote");
    expect((await call("GET", "/planning/to-plan?type=installation")).json().some((p: { projectId: string }) => p.projectId === projectId)).toBe(false);
  });
});
