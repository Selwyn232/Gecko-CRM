/**
 * Bird (bird.com) REST-client. De regio volgt uit de sleutel: "bk_eu1_…" → https://eu1.platform.bird.com.
 * Bewust klein: alleen wat het CRM gebruikt (Verify en Lookup).
 */
export class BirdError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

export function birdRegion(key: string) {
  return /^b[km]_([a-z]+\d)_/.exec(key)?.[1] ?? "eu1";
}

/** POST naar de Bird-API. Gooit BirdError bij 4xx/5xx, behalve de statussen in `allow`. */
export function birdClient(key: string, fetchImpl: typeof fetch = fetch) {
  const base = `https://${birdRegion(key)}.platform.bird.com`;
  return async function post<T>(path: string, body: unknown, opts: { idempotencyKey?: string; allow?: number[] } = {}): Promise<{ status: number; data: T }> {
    const res = await fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok && !opts.allow?.includes(res.status)) {
      const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new BirdError(res.status, err?.code ?? null, `Bird ${res.status}${err?.code ? ` ${err.code}` : ""}: ${(err?.message ?? text).slice(0, 300)}`);
    }
    return { status: res.status, data: data as T };
  };
}
export type BirdPost = ReturnType<typeof birdClient>;
