import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { observeAndSign } from "../src/service.js";
import { DEFAULT_POLICY } from "../src/policy.js";
import { recoverObservationSigner } from "../src/observation.js";
import { binding, liveReading, TEST_SIGNER_KEY, TSLA_UPDATED_AT } from "./fixtures.js";

const account = privateKeyToAccount(TEST_SIGNER_KEY);
const NOW = TSLA_UPDATED_AT + 120;
const SUNDAY_NOON = Date.UTC(2026, 11, 6, 17, 0, 0) / 1000; // ~42h after the source update

describe("observeAndSign", () => {
  it("D01 signs a fresh live reading and keeps its provenance", async () => {
    const record = await observeAndSign({ reading: liveReading(), binding: binding(), policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300, signer: account });
    expect(record.assessment.decision).toBe("proceed");
    expect(record.refusal).toBeUndefined();
    expect(record.signed?.signer).toBe(account.address);
    expect(record.signed?.observation.sourceTimestamp).toBe(TSLA_UPDATED_AT);
    expect(record.signed?.signatureExpiry).toBe(NOW + 300);
    const recovered = await recoverObservationSigner(binding(), record.signed!.observation, record.signed!.signature);
    expect(recovered).toBe(account.address);
  });

  it("D02 a stale reading produces a skip with reasons and no signature", async () => {
    const record = await observeAndSign({ reading: liveReading({ blockTimestamp: SUNDAY_NOON }), binding: binding(), policy: DEFAULT_POLICY, nowSec: SUNDAY_NOON, ttlSec: 300, signer: account });
    expect(record.assessment.decision).toBe("skip");
    expect(record.assessment.reasons).toEqual(["stale", "closed_session"]);
    expect(record.refusal).toBe("skip");
    expect(record.signed).toBeUndefined();
  });

  it("D03 a playback fixture is never signed, even when it would pass", async () => {
    const reading = liveReading({ source: "fixture", fixtureLabel: "fresh-friday-replay" });
    const record = await observeAndSign({ reading, binding: binding(), policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300, signer: account });
    expect(record.assessment.decision).toBe("proceed");
    expect(record.assessment.fixture).toBe(true);
    expect(record.refusal).toBe("fixture");
    expect(record.signed).toBeUndefined();
    expect(record.reading.fixtureLabel).toBe("fresh-friday-replay");
  });

  it("M1 never signs a reading whose source is not exactly live", async () => {
    for (const reading of [liveReading({ source: "replay" as unknown as "live" }), liveReading({ fixtureLabel: "x" })]) {
      const record = await observeAndSign({ reading, binding: binding(), policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300, signer: account });
      expect(record.refusal).toBe("fixture");
      expect(record.signed).toBeUndefined();
    }
  });

  it("signs nothing for a paused or future-dated reading", async () => {
    for (const reading of [liveReading({ paused: true }), liveReading({ sourceTimestamp: NOW + 5 })]) {
      const record = await observeAndSign({ reading, binding: binding(), policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300, signer: account });
      expect(record.refusal).toBe("skip");
      expect(record.signed).toBeUndefined();
    }
  });

  it("reports an asset mismatch as a refusal instead of signing", async () => {
    const wrong = binding({ asset: "0xb200000000000000000000Ab99cFa739E253872B" });
    const record = await observeAndSign({ reading: liveReading(), binding: wrong, policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300, signer: account });
    expect(record.refusal).toBe("asset_mismatch");
    expect(record.signed).toBeUndefined();
  });

  it("can assess without a signer (read-only dry run)", async () => {
    const record = await observeAndSign({ reading: liveReading(), binding: binding(), policy: DEFAULT_POLICY, nowSec: NOW, ttlSec: 300 });
    expect(record.assessment.decision).toBe("proceed");
    expect(record.refusal).toBe("no_signer");
  });
});
