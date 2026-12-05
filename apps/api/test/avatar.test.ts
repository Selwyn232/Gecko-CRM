import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setAvatarFetcher, setAvatarPollDelay } from "../src/modules/photos/avatar.js";
import { adminSession, createTestContext, type TestContext } from "./helpers.js";

let ctx: TestContext;
let headers: Record<string, string>;
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";
const AVATAR = Buffer.from("nep-avatar-jpeg");
const calls: { url: string; body?: unknown }[] = [];
let polls = 0;

beforeAll(async () => {
  process.env.BFL_API_KEY = "test-sleutel";
  ctx = await createTestContext();
  delete process.env.BFL_API_KEY;
  headers = (await adminSession(ctx)).headers;
  setAvatarPollDelay(1);
  setAvatarFetcher(async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith("/v1/flux-kontext-pro")) return Response.json({ id: "x", polling_url: "https://api.eu.bfl.ai/v1/get_result?id=x" });
    if (url.includes("get_result")) return Response.json(++polls < 2 ? { status: "Pending" } : { status: "Ready", result: { sample: "https://delivery.example/avatar.jpg" } });
    return new Response(AVATAR);
  });
});
afterAll(async () => {
  setAvatarFetcher(null);
  await ctx.close();
});

const inject = (method: "GET" | "POST" | "PUT", url: string, payload?: unknown) => ctx.app.inject({ method, url: `/api${url}`, headers, payload: payload as object });

describe("Gecko-avatar (B92)", () => {
  it("maakt een voorstel uit de profielfoto, opslaan, en een nieuwe selfie wist de avatar", async () => {
    // Zonder profielfoto kan het niet
    expect((await inject("POST", "/auth/me/avatar/generate")).statusCode).toBe(404);
    expect((await inject("PUT", "/auth/me/photo", { dataUrl: JPEG })).statusCode).toBe(200);
    let me = (await inject("GET", "/auth/me")).json();
    expect(me).toMatchObject({ hasPhoto: true, hasAvatar: false, avatarAvailable: true });

    const gen = await inject("POST", "/auth/me/avatar/generate");
    expect(gen.statusCode, gen.body).toBe(200);
    expect(gen.json().dataUrl).toBe(`data:image/jpeg;base64,${AVATAR.toString("base64")}`);
    // Alleen de foto en de vaste stijl gaan naar Black Forest Labs, geen naam of e-mail
    const sent = calls[0]!.body as Record<string, unknown>;
    expect(calls[0]!.url).toBe("https://api.eu.bfl.ai/v1/flux-kontext-pro");
    expect(sent.input_image).toBe(JPEG.split(",")[1]);
    expect(JSON.stringify(sent)).not.toMatch(/Test Gebruiker|@gecko\.test/);

    expect((await inject("PUT", "/auth/me/avatar", { dataUrl: JPEG })).statusCode).toBe(200);
    me = (await inject("GET", "/auth/me")).json();
    expect(me.hasAvatar).toBe(true);
    const img = await inject("GET", `/users/${me.id}/avatar`);
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/jpeg");

    await inject("PUT", "/auth/me/photo", { dataUrl: JPEG });
    expect((await inject("GET", "/auth/me")).json().hasAvatar).toBe(false);
  });

  it("fout bij Black Forest Labs: nette melding", async () => {
    setAvatarFetcher(async () => new Response("kapot", { status: 500 }));
    const r = await inject("POST", "/auth/me/avatar/generate");
    expect(r.statusCode).toBe(502);
    expect(r.json().error.code).toBe("avatar_failed");
  });
});
