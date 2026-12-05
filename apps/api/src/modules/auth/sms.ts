import { randomInt } from "node:crypto";
import type { Config } from "../../config.js";
import { birdClient, type BirdPost } from "../bird/client.js";

/** Versturen van een sms (2FA-codes). Bewust minimaal: één bericht naar één nummer. */
export interface SmsTransport {
  readonly name: string;
  send(to: string, text: string, reference?: string): Promise<void>;
}

/**
 * CM.com (Breda) Business Messaging, JSON-API.
 * Nummer in internationaal formaat met 00 (de API accepteert ook +, 00 is het gedocumenteerde formaat).
 */
export class CmSmsTransport implements SmsTransport {
  readonly name = "cm";
  constructor(
    private readonly productToken: string,
    private readonly sender: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(to: string, text: string, reference?: string) {
    const number = to.startsWith("+") ? `00${to.slice(1)}` : to;
    const res = await this.fetchImpl("https://gw.cmtelecom.com/v1.0/message", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: {
          authentication: { producttoken: this.productToken },
          msg: [{ from: this.sender, to: [{ number }], body: { type: "auto", content: text }, reference: reference?.slice(0, 32) }],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`CM.com ${res.status}: ${detail.slice(0, 300)}`);
    }
  }
}

export function smsTransportFromConfig(config: Config): SmsTransport | null {
  return config.CM_PRODUCT_TOKEN ? new CmSmsTransport(config.CM_PRODUCT_TOKEN, config.SMS_SENDER) : null;
}

/**
 * Verstuurt en controleert verificatiecodes (2FA, straks ook ondertekenen van contracten).
 * - "local": het CRM maakt de code zelf en verstuurt hem als sms (CM.com); de hash staat in sms_codes.
 * - "bird": Bird Verify maakt, verstuurt en controleert de code (WhatsApp of sms, met terugval) (B91).
 */
export interface CodeSender {
  readonly name: string;
  /** Verstuurt een code. Geeft de code terug als het CRM hem zelf controleert, anders null. */
  send(phone: string, reference: string): Promise<{ code: string | null; channel: string | null }>;
  /** Alleen bij code === null: controleert de code bij de provider. */
  check?(phone: string, code: string): Promise<boolean>;
  /** Code niet ontvangen: stuur via het volgende kanaal (bv. sms in plaats van WhatsApp). */
  nextChannel?(phone: string): Promise<{ channel: string | null }>;
}

export const SMS_CODE_MINUTES = 5;

/** Eigen code, verstuurd via een sms-transport (CM.com of in tests het geheugen). */
export function localCodeSender(transport: SmsTransport, appName: string): CodeSender {
  return {
    name: transport.name,
    async send(phone, reference) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      await transport.send(phone, `Uw code voor ${appName}: ${code}. Geldig ${SMS_CODE_MINUTES} minuten. Deel deze code met niemand.`, reference);
      return { code, channel: "sms" };
    },
  };
}

interface BirdVerification {
  id: string;
  status: string;
  last_channel?: string | null;
}

/** Bird Verify: Bird maakt de code, kiest het kanaal (in NL meestal eerst WhatsApp, dan sms) en controleert hem. */
export class BirdCodeSender implements CodeSender {
  readonly name = "bird";
  private readonly post: BirdPost;
  constructor(key: string, fetchImpl: typeof fetch = fetch) {
    this.post = birdClient(key, fetchImpl);
  }

  async send(phone: string, reference: string) {
    const { data } = await this.post<BirdVerification>(
      "/v1/verify/verifications",
      { to: { phone_number: phone }, options: { language: "nl", code_length: 6 }, metadata: { reference } },
      { idempotencyKey: `gecko-verify/${reference}` },
    );
    return { code: null, channel: data.last_channel ?? null };
  }

  async check(phone: string, code: string) {
    // 404 = geen lopende verificatie (verlopen of al gebruikt): gewoon "onjuist".
    const { status, data } = await this.post<{ success?: boolean }>("/v1/verify/verifications/check", { to: { phone_number: phone }, code }, { allow: [404] });
    return status === 200 && data.success === true;
  }

  async nextChannel(phone: string) {
    const { data } = await this.post<BirdVerification>("/v1/verify/verifications/next-channel", { to: { phone_number: phone } });
    return { channel: data.last_channel ?? null };
  }
}

/** Bird als er een sleutel is, anders CM.com (eigen code), anders niets. */
export function codeSenderFromConfig(config: Config, transport: SmsTransport | null): CodeSender | null {
  if (config.BIRD_API_KEY) return new BirdCodeSender(config.BIRD_API_KEY);
  return transport ? localCodeSender(transport, config.APP_NAME) : null;
}

/** Voor tests: onthoudt verstuurde berichten. */
export class MemorySmsTransport implements SmsTransport {
  readonly name = "memory";
  readonly sent: { to: string; text: string }[] = [];
  fail = false;
  async send(to: string, text: string) {
    if (this.fail) throw new Error("versturen mislukt (test)");
    this.sent.push({ to, text });
  }
}
