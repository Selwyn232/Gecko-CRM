import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { birdRegion } from "../src/modules/bird/client.js";
import { lookupContact, setLookupFetcher, toE164 } from "../src/modules/bird/lookup.js";
import { adminSession } from "./helpers.js";
import { BirdCodeSender } from "../src/modules/auth/sms.js";
import { createTestContext, makeUser, PASSWORD, type TestContext } from "./helpers.js";

/** Nagebootste Bird Verify-API: onthoudt per nummer de code en het kanaal. */
function fakeBird() {
  const calls: { path: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const live = new Map<string, { code: string; channels: string[]; at: number }>();
  const plan = ["whatsapp", "sms"];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body)) as { to: { phone_number: string }; code?: string };
    calls.push({ path, body: body as Record<string, unknown>, headers: init.headers as Record<string, string> });
    const phone = body.to.phone_number;
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (path === "/v1/verify/verifications") {
      const v = live.get(phone) ?? { code: String(100000 + live.size), channels: [], at: 0 };
      v.at = 0;
      v.channels.push(plan[0]!);
      live.set(phone, v);
      return json(201, { id: "vrf_1", status: "pending", last_channel: plan[0] });
    }
    if (path === "/v1/verify/verifications/next-channel") {
      const v = live.get(phone);
      if (!v) return json(404, { error: { code: "E13000", message: "not found" } });
      const next = plan[v.channels.length];
      if (!next) return json(422, { error: { code: "NoNextChannel", message: "none" } });
      v.channels.push(next);
      return json(200, { id: "vrf_1", status: "pending", last_channel: next });
    }
    if (path === "/v1/verify/verifications/check") {
      const v = live.get(phone);
      if (!v) return json(404, { error: { code: "E13000", message: "not found" } });
      if (v.code !== body.code) return json(200, { success: false, reason: "incorrect_code" });
      live.delete(phone);
      return json(200, { success: true });
    }
    return json(404, { error: { code: "E01006", message: "route" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, live };
}

const bird = fakeBird();
let ctx: TestContext;
const inject = (method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api${url}`, headers, payload: payload as object });
async function login(email: string) {
  const r = await inject("POST", "/auth/login", {}, { email, password: PASSWORD });
  return { headers: { authorization: `Bearer ${r.json().token}` }, mfa: r.json().mfa as string };
}

beforeAll(async () => {
  ctx = await createTestContext({ codeSender: new BirdCodeSender("bk_eu1_test", bird.fetchImpl) });
});
afterAll(() => ctx.close());

describe("Bird", () => {
  it("regio volgt uit de sleutel", () => {
    expect(birdRegion("bk_eu1_abc")).toBe("eu1");
    expect(birdRegion("bk_us1_abc")).toBe("us1");
    expect(birdRegion("vreemd")).toBe("eu1");
  });

  it("2FA via Bird Verify: Bird maakt en controleert de code; het CRM slaat geen code op (B91)", async () => {
    const u = await makeUser(ctx.db, ["installatiepartner"]);
    const { headers } = await login(u.email);
    const setup = await inject("POST", "/auth/mfa/sms/setup", headers, { phone: "06 12345678" });
    expect(setup.statusCode, setup.body).toBe(200);
    expect(setup.json()).toMatchObject({ phone: "06 ••••• 678", channel: "WhatsApp" });
    const sent = bird.calls.at(-1)!;
    expect(sent.path).toBe("/v1/verify/verifications");
    expect(sent.body).toMatchObject({ to: { phone_number: "+31612345678" }, options: { language: "nl" } });
    expect(sent.headers.authorization).toBe("Bearer bk_eu1_test");

    // Code niet ontvangen → volgend kanaal (sms)
    const other = await inject("POST", "/auth/mfa/sms/resend", headers, { purpose: "setup" });
    expect(other.statusCode, other.body).toBe(200);
    expect(other.json().channel).toBe("sms");
    expect(bird.calls.at(-1)!.path).toBe("/v1/verify/verifications/next-channel");

    expect((await inject("POST", "/auth/mfa/sms/enable", headers, { code: "999999" })).json().error.code).toBe("invalid_code");
    const code = bird.live.get("+31612345678")!.code;
    const ok = await inject("POST", "/auth/mfa/sms/enable", headers, { code });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await inject("GET", "/auth/me", headers)).json()).toMatchObject({ mfaMethod: "sms", smsPhone: "06 ••••• 678" });
  });

  it("Bird onbereikbaar: duidelijke fout, geen bruikbare code", async () => {
    const broken = new BirdCodeSender("bk_eu1_x", (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch);
    await expect(broken.send("+31600000000", "ref")).rejects.toThrow(/Bird 500/);
    expect(await broken.check("+31600000000", "123456").catch(() => false)).toBe(false);
  });
});

describe("Bird Lookup (controle bij het invoeren van een klant)", () => {
  const lookups: string[] = [];
  beforeAll(() => {
    setLookupFetcher((async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = JSON.parse(String(init.body)) as { phone_number?: string; email?: string };
      lookups.push(path);
      const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
      if (path === "/v1/lookup/phone-number") {
        if (body.phone_number === "+31201234567") return json(200, { line_type: "fixed_line", country_code: "NL" });
        if (body.phone_number === "+31699999999") return json(422, { error: { code: "E22000", message: "invalid" } });
        return json(200, { line_type: "mobile", country_code: "NL" });
      }
      if (body.email === "jan@gmial.com") return json(200, { result: "typo", did_you_mean: "jan@gmail.com", delivery_confidence: 10, flags: [] });
      if (body.email === "weg@nergens.invalid") return json(200, { result: "undeliverable", reason: "invalid_domain", delivery_confidence: 0, flags: [] });
      return json(200, { result: "valid", delivery_confidence: 95, flags: [] });
    }) as unknown as typeof fetch);
  });

  it("Nederlandse notatie wordt internationaal", () => {
    expect(toE164("06 12 34 56 78")).toBe("+31612345678");
    expect(toE164("020-1234567")).toBe("+31201234567");
    expect(toE164("0032 470 12 34 56")).toBe("+32470123456");
    expect(toE164("12")).toBeNull();
  });

  it("mobiel, vast nummer, onbestaand nummer, tikfout en onbestaand domein", async () => {
    const key = "bk_eu1_test";
    expect(await lookupContact(ctx.db, key, "phone", "06 12345678")).toMatchObject({ status: "ok", lineType: "mobile" });
    expect(await lookupContact(ctx.db, key, "phone", "020 1234567")).toMatchObject({ status: "warning", lineType: "fixed_line" });
    expect(await lookupContact(ctx.db, key, "phone", "06 99999999")).toMatchObject({ status: "error" });
    expect(await lookupContact(ctx.db, key, "email", "jan@gmial.com")).toMatchObject({ status: "warning", suggestion: "jan@gmail.com" });
    expect(await lookupContact(ctx.db, key, "email", "weg@nergens.invalid")).toMatchObject({ status: "error" });
    expect(await lookupContact(ctx.db, key, "email", "geen-adres")).toMatchObject({ status: "error" });
  });

  it("zelfde adres nogmaals: uit de cache, Bird wordt niet opnieuw betaald", async () => {
    const before = lookups.length;
    await lookupContact(ctx.db, "bk_eu1_test", "phone", "0612345678");
    await lookupContact(ctx.db, "bk_eu1_test", "email", "jan@gmial.com");
    expect(lookups.length).toBe(before);
  });

  it("route: zonder Bird-sleutel 'niet ingesteld'; zonder recht geweigerd", async () => {
    const admin = (await adminSession(ctx)).headers;
    const r = await inject("POST", "/lookup", admin, { kind: "phone", value: "0612345678" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().status).toBe("unavailable");
    const u = await makeUser(ctx.db, ["installatiepartner"]);
    const { headers } = await login(u.email);
    expect((await inject("POST", "/lookup", headers, { kind: "phone", value: "0612345678" })).statusCode).toBe(403);
  });
});
