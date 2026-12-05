import { createHmac, timingSafeEqual } from "node:crypto";
import { webhookEventSchema, type WebhookEvent } from "./types.js";

/** Header carrying `t=<unix seconds>,kid=<key id>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
export const WEBHOOK_SIGNATURE_HEADER = "AgentBank-Signature";
export const DEFAULT_TOLERANCE_SEC = 300;

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

export interface WebhookKey {
  readonly kid: string;
  readonly secret: string;
}

function mac(secret: string, timestamp: number, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** Produce the signature header value for a delivery body. */
export function signWebhookBody(body: string, key: WebhookKey, timestampSec: number): string {
  return `t=${timestampSec},kid=${key.kid},v1=${mac(key.secret, timestampSec, body)}`;
}

function parseHeader(header: string): { t: number; kid: string; v1: string } {
  const parts = new Map(
    header.split(",").map((part) => {
      const eq = part.indexOf("=");
      return [part.slice(0, eq).trim(), part.slice(eq + 1).trim()] as const;
    }),
  );
  const t = Number(parts.get("t"));
  const kid = parts.get("kid");
  const v1 = parts.get("v1");
  if (!Number.isInteger(t) || !kid || !v1 || !/^[0-9a-f]{64}$/.test(v1)) {
    throw new WebhookVerificationError("malformed signature header");
  }
  return { t, kid, v1 };
}

export interface VerifyInput {
  /** The raw request body exactly as received; re-serialized JSON will not verify. */
  readonly body: string;
  readonly header: string;
  /** Accepted keys by key ID. List the old and the new key during a rotation. */
  readonly secrets: Readonly<Record<string, string>>;
  readonly nowSec: number;
  readonly toleranceSec?: number;
}

/**
 * Check the signature and timestamp, then parse the event. Consumers should also deduplicate by event ID
 * (delivery is at least once) and fetch current state from the API when events arrive out of order.
 */
export function verifyWebhook(input: VerifyInput): WebhookEvent {
  const { t, kid, v1 } = parseHeader(input.header);
  const secret = input.secrets[kid];
  if (secret === undefined) throw new WebhookVerificationError(`unknown key ID ${kid}`);
  const tolerance = input.toleranceSec ?? DEFAULT_TOLERANCE_SEC;
  if (Math.abs(input.nowSec - t) > tolerance) throw new WebhookVerificationError("timestamp outside tolerance");
  const expected = Buffer.from(mac(secret, t, input.body), "hex");
  if (!timingSafeEqual(expected, Buffer.from(v1, "hex"))) throw new WebhookVerificationError("signature mismatch");

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body);
  } catch {
    throw new WebhookVerificationError("body is not JSON");
  }
  const event = webhookEventSchema.safeParse(parsed);
  if (!event.success) throw new WebhookVerificationError("body is not a valid Agent Bank event");
  return event.data;
}
