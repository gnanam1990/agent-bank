import { describe, expect, it } from "vitest";
import { WebhookVerificationError, signWebhookBody, verifyWebhook } from "../src/webhooks.js";

const event = {
  id: "evt_0001",
  type: "payment.settled",
  version: 1,
  createdAt: 1_800_000_000,
  owner: "0x00000000000000000000000000000000000000aa",
  sequence: 1,
  resource: { kind: "request", id: "req_1" },
  data: { amount: "12000000" },
};
const body = JSON.stringify(event);
const secrets = { k1: "whsec_test_one", k2: "whsec_test_two" };

describe("webhook signatures", () => {
  it("verifies a body signed with an active key and returns the event", () => {
    const header = signWebhookBody(body, { kid: "k1", secret: secrets.k1 }, 1_800_000_010);
    const verified = verifyWebhook({ body, header, secrets, nowSec: 1_800_000_020 });
    expect(verified.id).toBe("evt_0001");
    expect(verified.type).toBe("payment.settled");
  });

  it("accepts a rotated key while the old one is still listed", () => {
    const header = signWebhookBody(body, { kid: "k2", secret: secrets.k2 }, 1_800_000_010);
    expect(verifyWebhook({ body, header, secrets, nowSec: 1_800_000_010 }).id).toBe("evt_0001");
  });

  it("rejects a tampered body", () => {
    const header = signWebhookBody(body, { kid: "k1", secret: secrets.k1 }, 1_800_000_010);
    const tampered = body.replace("12000000", "99000000");
    expect(() => verifyWebhook({ body: tampered, header, secrets, nowSec: 1_800_000_010 })).toThrow(WebhookVerificationError);
  });

  it("rejects an unknown key, a wrong secret and a stale timestamp", () => {
    const unknownKid = signWebhookBody(body, { kid: "k9", secret: "whsec_other" }, 1_800_000_010);
    expect(() => verifyWebhook({ body, header: unknownKid, secrets, nowSec: 1_800_000_010 })).toThrow(/unknown key/);
    const wrongSecret = signWebhookBody(body, { kid: "k1", secret: "whsec_wrong" }, 1_800_000_010);
    expect(() => verifyWebhook({ body, header: wrongSecret, secrets, nowSec: 1_800_000_010 })).toThrow(/signature/);
    const old = signWebhookBody(body, { kid: "k1", secret: secrets.k1 }, 1_800_000_000);
    expect(() => verifyWebhook({ body, header: old, secrets, nowSec: 1_800_000_000 + 301 })).toThrow(/timestamp/);
  });

  it("rejects a malformed header and a malformed event", () => {
    expect(() => verifyWebhook({ body, header: "garbage", secrets, nowSec: 1 })).toThrow(/header/);
    const badBody = JSON.stringify({ ...event, type: "payment.unknown" });
    const header = signWebhookBody(badBody, { kid: "k1", secret: secrets.k1 }, 100);
    expect(() => verifyWebhook({ body: badBody, header, secrets, nowSec: 100 })).toThrow(WebhookVerificationError);
  });
});
