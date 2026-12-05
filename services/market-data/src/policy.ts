import type { Assessment, FeedReading, SkipReason } from "./types.js";

export interface MarketSession {
  /** IANA time zone the session days are evaluated in. */
  readonly timeZone: string;
  /** Open weekdays, ISO numbering (1 = Monday … 7 = Sunday). */
  readonly openWeekdays: readonly number[];
  /** Rehearsal override; the live demo keeps this false. */
  readonly alwaysOpen: boolean;
}

export interface ObservationPolicy {
  /** Maximum age of the feed's updatedAt. Must not exceed the contract's MAX_OBSERVATION_AGE. */
  readonly maxSourceAgeSec: number;
  /** Maximum gap between the RPC's latest block time and this service's clock (catches a stuck node). */
  readonly maxChainSkewSec: number;
  readonly session: MarketSession;
}

/**
 * Demo policy. The NAV feeds update 24/5 on a 0.5% deviation or a 24-hour heartbeat, so a quiet but
 * healthy weekday feed can be up to 24 hours old; 25 hours allows for that with an hour of margin.
 * Weekends in New York are treated as closed. Exchange holidays are not modelled; the freshness
 * limit still catches a feed that stopped updating.
 */
export const DEFAULT_POLICY: ObservationPolicy = {
  maxSourceAgeSec: 25 * 60 * 60,
  maxChainSkewSec: 60,
  session: { timeZone: "America/New_York", openWeekdays: [1, 2, 3, 4, 5], alwaysOpen: false },
};

const WEEKDAY_INDEX: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function isSessionOpen(session: MarketSession, nowSec: number): boolean {
  if (session.alwaysOpen) return true;
  const label = new Intl.DateTimeFormat("en-US", { timeZone: session.timeZone, weekday: "short" }).format(
    new Date(nowSec * 1000),
  );
  const weekday = WEEKDAY_INDEX[label];
  return weekday !== undefined && session.openWeekdays.includes(weekday);
}

/** Decide whether a reading may back a debit. Lists every failing check, in a stable order. */
export function assessReading(reading: FeedReading, policy: ObservationPolicy, nowSec: number): Assessment {
  const sourceAgeSec = nowSec - reading.sourceTimestamp;
  const checks: ReadonlyArray<readonly [SkipReason, boolean]> = [
    ["paused", reading.paused],
    ["missing_timestamp", reading.sourceTimestamp <= 0],
    ["non_positive_price", reading.answer <= 0n],
    ["incomplete_round", reading.answeredInRound < reading.roundId],
    ["future_dated", reading.sourceTimestamp > 0 && sourceAgeSec < 0],
    ["stale", reading.sourceTimestamp > 0 && sourceAgeSec > policy.maxSourceAgeSec],
    ["closed_session", !isSessionOpen(policy.session, nowSec)],
    ["chain_time_skew", Math.abs(nowSec - reading.blockTimestamp) > policy.maxChainSkewSec],
  ];
  const reasons = checks.filter(([, failed]) => failed).map(([reason]) => reason);
  return {
    decision: reasons.length === 0 ? "proceed" : "skip",
    reasons,
    sourceAgeSec,
    assessedAt: nowSec,
    // Fail closed: anything not explicitly live (or carrying a fixture label) is playback.
    fixture: reading.source !== "live" || reading.fixtureLabel !== undefined,
  };
}
