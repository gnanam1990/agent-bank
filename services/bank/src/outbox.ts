import { randomUUID } from "node:crypto";
import { WEBHOOK_SIGNATURE_HEADER, signWebhookBody, type WebhookEvent, type WebhookEventType } from "@agent-bank/sdk";
import type { Store } from "./db/store.js";
import { publicOnlyFetch } from "./netguard.js";

export interface EnqueueInput {
  readonly owner: string;
  readonly type: WebhookEventType;
  readonly resource: WebhookEvent["resource"];
  readonly data: Record<string, unknown>;
  /** One logical change maps to one event, however many times it is observed. */
  readonly dedupeKey: string;
  readonly now: number;
}

/** Append a versioned event to the owner's outbox. Call inside the transaction that commits the change. */
export function enqueueEvent(store: Store, input: EnqueueInput): void {
  const eventId = `evt_${randomUUID()}`;
  store.enqueueEvent({
    eventId,
    owner: input.owner,
    type: input.type,
    dedupeKey: input.dedupeKey,
    now: input.now,
    build: (sequence) => {
      const event: WebhookEvent = {
        id: eventId,
        type: input.type,
        version: 1,
        createdAt: input.now,
        owner: input.owner,
        sequence,
        resource: input.resource,
        data: input.data,
      };
      return JSON.stringify(event);
    },
  });
}

export interface DeliveryOptions {
  /** Webhook transport; defaults to publicOnlyFetch (https, public hosts only, connection pinned to vetted addresses). */
  readonly fetchFn?: typeof fetch;
  readonly nowSec: () => number;
  readonly timeoutMs?: number;
  /** Attempts before a delivery is marked failed. The event stays in the outbox and in the API either way. */
  readonly maxAttempts?: number;
}

/** Seconds to wait after the given number of failed attempts: 10s, 20s, 40s … capped at one hour. */
export function backoffSec(attempts: number): number {
  return Math.min(3600, 10 * 2 ** Math.max(0, attempts - 1));
}

/**
 * Deliver due webhook attempts once. A failed delivery retries only the notification; it never touches the
 * payment, which is already committed. Returns the number of successful deliveries.
 */
export async function deliverDue(store: Store, opts: DeliveryOptions): Promise<number> {
  const fetchFn = opts.fetchFn ?? publicOnlyFetch;
  const maxAttempts = opts.maxAttempts ?? 8;
  let delivered = 0;
  for (const due of store.dueDeliveries(opts.nowSec())) {
    const now = opts.nowSec();
    const header = signWebhookBody(due.body, { kid: due.kid, secret: due.secret }, now);
    let error: string | undefined;
    try {
      const res = await fetchFn(due.url, {
        method: "POST",
        headers: { "content-type": "application/json", [WEBHOOK_SIGNATURE_HEADER]: header },
        body: due.body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        redirect: "manual",
      });
      if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
    } catch (err) {
      error = err instanceof Error ? err.message : "delivery failed";
    }
    if (error === undefined) {
      store.markDelivered(due.event_id, due.endpoint_id, now);
      delivered++;
    } else {
      const attempts = due.attempts + 1;
      store.markAttemptFailed(due.event_id, due.endpoint_id, error, attempts >= maxAttempts ? null : now + backoffSec(attempts));
    }
  }
  return delivered;
}
