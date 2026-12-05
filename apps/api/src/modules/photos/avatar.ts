/**
 * B92: Gecko-avatar. De profielfoto wordt door Black Forest Labs (FLUX Kontext, EU-server) omgezet naar een
 * vlakke illustratie in de Gecko-stijl. Er gaat alleen de foto heen, geen naam of andere gegevens.
 */
import { AppError, badRequest } from "../../lib/errors.js";

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (url, init) => fetch(url, init);
export function setAvatarFetcher(f: Fetcher | null) {
  fetcher = f ?? ((url, init) => fetch(url, init));
}
/** In tests geen echte wachttijd tussen het opvragen van de status. */
let pollDelayMs = 1500;
export function setAvatarPollDelay(ms: number) {
  pollDelayMs = ms;
}

const HOST = "https://api.eu.bfl.ai";

/** Vaste stijl (gekozen 5-12-2026: variant A, "effen, gecko als speldje"). */
export const AVATAR_PROMPT =
  "Turn this photo into a modern flat vector illustration for a professional company team page: minimal clean geometric shapes, " +
  "subtle two-tone shading, thin consistent dark brown outlines, limited palette of Gecko orange (#FC8801), warm cream (#FFF1E0), " +
  "skin tones and dark brown (#1C1712). Calm, friendly, confident adult expression with a natural closed-mouth smile. " +
  "Keep the person recognizable: same face shape, hairstyle, facial hair, glasses if any, and skin tone. Head and shoulders, centered, looking at the viewer. " +
  "The person wears a plain orange crew-neck sweater. A tiny minimal orange gecko icon like an enamel pin on the chest. " +
  "Background: solid flat cream color, nothing else. No text.";

export const avatarAvailable = (key: string | undefined) => Boolean(key);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Maakt een avatar van een JPEG; geeft de JPEG van de avatar terug (1024×1024). Elke aanroep geeft een andere variant. */
export async function generateAvatar(key: string | undefined, jpeg: Buffer): Promise<Buffer> {
  if (!key) throw badRequest("avatar_unavailable", "Avatars maken staat (nog) niet aan");
  const start = await fetcher(`${HOST}/v1/flux-kontext-pro`, {
    method: "POST",
    headers: { "x-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      prompt: AVATAR_PROMPT,
      input_image: jpeg.toString("base64"),
      aspect_ratio: "1:1",
      output_format: "jpeg",
      seed: Math.floor(Math.random() * 1_000_000),
      safety_tolerance: 2,
    }),
  }).catch(() => null);
  if (!start?.ok) throw new AppError(502, "avatar_failed", "De avatar kon niet worden gemaakt. Probeer het zo nog eens.");
  const { polling_url: pollingUrl } = (await start.json()) as { polling_url?: string };
  if (!pollingUrl?.startsWith("https://")) throw new AppError(502, "avatar_failed", "De avatar kon niet worden gemaakt.");
  // Meestal klaar binnen 10–20 seconden; na 90 seconden opgeven.
  for (let i = 0; i < 60; i++) {
    await sleep(pollDelayMs);
    const r = await fetcher(pollingUrl, { headers: { "x-key": key, accept: "application/json" } }).catch(() => null);
    if (!r?.ok) continue;
    const j = (await r.json()) as { status: string; result?: { sample?: string } };
    if (j.status === "Ready" && j.result?.sample) {
      const img = await fetcher(j.result.sample);
      if (!img.ok) break;
      return Buffer.from(await img.arrayBuffer());
    }
    if (/moderated|error|failed/i.test(j.status)) {
      throw new AppError(502, "avatar_failed", j.status.includes("Moderated") ? "Deze foto kon niet worden omgezet. Maak een nieuwe selfie en probeer opnieuw." : "De avatar kon niet worden gemaakt. Probeer het opnieuw.");
    }
  }
  throw new AppError(504, "avatar_timeout", "Het maken van de avatar duurt te lang. Probeer het opnieuw.");
}
