import { describe, expect, it } from "vitest";
import { assessReading, DEFAULT_POLICY, isSessionOpen } from "../src/policy.js";
import { liveReading, TSLA_UPDATED_AT } from "./fixtures.js";

const FRIDAY_EVENING = TSLA_UPDATED_AT + 120; // Fri 18:12 New York
const SATURDAY = Date.UTC(2026, 11, 5, 12, 0, 0) / 1000; // Sat 07:00 New York
const MONDAY_EARLY = Date.UTC(2026, 11, 7, 5, 30, 0) / 1000; // Mon 00:30 New York
const SUNDAY_LATE = Date.UTC(2026, 11, 7, 4, 30, 0) / 1000; // Sun 23:30 New York
const SUNDAY_NOON = Date.UTC(2026, 11, 6, 17, 0, 0) / 1000; // Sun 12:00 New York, ~42h after the source

describe("D01 fresh, mapped, unpaused reading", () => {
  it("proceeds and reports the source age", () => {
    const a = assessReading(liveReading(), DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.decision).toBe("proceed");
    expect(a.reasons).toEqual([]);
    expect(a.sourceAgeSec).toBe(120);
    expect(a.assessedAt).toBe(FRIDAY_EVENING);
    expect(a.fixture).toBe(false);
  });

  it("accepts a reading exactly at the freshness limit", () => {
    const now = TSLA_UPDATED_AT + DEFAULT_POLICY.maxSourceAgeSec;
    const policy = { ...DEFAULT_POLICY, session: { ...DEFAULT_POLICY.session, alwaysOpen: true } };
    expect(assessReading(liveReading({ blockTimestamp: now }), policy, now).decision).toBe("proceed");
  });
});

describe("D02 skip reasons", () => {
  it("skips a stale reading even though the read itself is fresh", () => {
    const reading = liveReading({ observedAt: FRIDAY_EVENING });
    const policy = { ...DEFAULT_POLICY, maxSourceAgeSec: 60 };
    const a = assessReading(reading, policy, FRIDAY_EVENING);
    expect(a.decision).toBe("skip");
    expect(a.reasons).toEqual(["stale"]);
  });

  it("skips one second past the freshness limit", () => {
    const now = TSLA_UPDATED_AT + DEFAULT_POLICY.maxSourceAgeSec + 1;
    const policy = { ...DEFAULT_POLICY, session: { ...DEFAULT_POLICY.session, alwaysOpen: true } };
    expect(assessReading(liveReading({ blockTimestamp: now }), policy, now).reasons).toEqual(["stale"]);
  });

  it("skips a paused feed", () => {
    const a = assessReading(liveReading({ paused: true }), DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.decision).toBe("skip");
    expect(a.reasons).toContain("paused");
  });

  it("skips a future-dated source timestamp", () => {
    const a = assessReading(liveReading({ sourceTimestamp: FRIDAY_EVENING + 1 }), DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.reasons).toContain("future_dated");
    expect(a.sourceAgeSec).toBe(-1);
  });

  it("skips a missing source timestamp", () => {
    const a = assessReading(liveReading({ sourceTimestamp: 0 }), DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.reasons).toEqual(["missing_timestamp"]);
  });

  it("skips zero and negative prices", () => {
    expect(assessReading(liveReading({ answer: 0n }), DEFAULT_POLICY, FRIDAY_EVENING).reasons).toEqual([
      "non_positive_price",
    ]);
    expect(assessReading(liveReading({ answer: -1n }), DEFAULT_POLICY, FRIDAY_EVENING).reasons).toEqual([
      "non_positive_price",
    ]);
  });

  it("skips an incomplete round", () => {
    const a = assessReading(liveReading({ answeredInRound: 1n }), DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.reasons).toEqual(["incomplete_round"]);
  });

  it("skips outside the market session (weekend)", () => {
    const reading = liveReading({ sourceTimestamp: SATURDAY - 60, blockTimestamp: SATURDAY });
    const a = assessReading(reading, DEFAULT_POLICY, SATURDAY);
    expect(a.decision).toBe("skip");
    expect(a.reasons).toEqual(["closed_session"]);
  });

  it("lists every failing check", () => {
    const reading = liveReading({ paused: true, answer: 0n });
    const a = assessReading(reading, DEFAULT_POLICY, SUNDAY_NOON);
    expect(a.reasons).toEqual(["paused", "non_positive_price", "stale", "closed_session", "chain_time_skew"]);
  });

  it("skips when the RPC's latest block lags wall-clock time (stuck node)", () => {
    const reading = liveReading({ blockTimestamp: FRIDAY_EVENING - DEFAULT_POLICY.maxChainSkewSec - 1 });
    expect(assessReading(reading, DEFAULT_POLICY, FRIDAY_EVENING).reasons).toEqual(["chain_time_skew"]);
  });

  it("tolerates chain time within the skew bound in either direction", () => {
    const behind = liveReading({ blockTimestamp: FRIDAY_EVENING - DEFAULT_POLICY.maxChainSkewSec });
    const ahead = liveReading({ blockTimestamp: FRIDAY_EVENING + DEFAULT_POLICY.maxChainSkewSec });
    expect(assessReading(behind, DEFAULT_POLICY, FRIDAY_EVENING).decision).toBe("proceed");
    expect(assessReading(ahead, DEFAULT_POLICY, FRIDAY_EVENING).decision).toBe("proceed");
  });
});

describe("fixtures are labelled", () => {
  it("marks a playback fixture and keeps its original source timestamp", () => {
    const reading = liveReading({ source: "fixture", fixtureLabel: "stale-weekend-replay" });
    const a = assessReading(reading, DEFAULT_POLICY, FRIDAY_EVENING);
    expect(a.fixture).toBe(true);
    expect(reading.sourceTimestamp).toBe(TSLA_UPDATED_AT);
  });

  it("treats any source other than exactly \"live\" as a fixture (fail closed)", () => {
    const replay = liveReading({ source: "replay" as unknown as "live" });
    expect(assessReading(replay, DEFAULT_POLICY, FRIDAY_EVENING).fixture).toBe(true);
    const labelled = liveReading({ fixtureLabel: "recorded" });
    expect(assessReading(labelled, DEFAULT_POLICY, FRIDAY_EVENING).fixture).toBe(true);
  });
});

describe("market session (New York weekdays; conservative versus the feeds' Sunday-evening reopen)", () => {
  it("is open on a weekday in New York and closed at the weekend", () => {
    expect(isSessionOpen(DEFAULT_POLICY.session, FRIDAY_EVENING)).toBe(true);
    expect(isSessionOpen(DEFAULT_POLICY.session, SATURDAY)).toBe(false);
    expect(isSessionOpen(DEFAULT_POLICY.session, SUNDAY_LATE)).toBe(false);
    expect(isSessionOpen(DEFAULT_POLICY.session, MONDAY_EARLY)).toBe(true);
  });

  it("can be forced open for rehearsal", () => {
    expect(isSessionOpen({ ...DEFAULT_POLICY.session, alwaysOpen: true }, SATURDAY)).toBe(true);
  });
});
