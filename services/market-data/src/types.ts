import type { Address } from "viem";

/** One read of a stock's NAV feed and registry state, pinned to a single Base Mainnet block. */
export interface FeedReading {
  /** "live" readings come from the chain; "fixture" readings are labelled playback and are never signed. */
  readonly source: "live" | "fixture";
  readonly fixtureLabel?: string;
  readonly sourceChainId: number;
  readonly symbol: string;
  readonly token: Address;
  readonly feed: Address;
  readonly roundId: bigint;
  readonly answeredInRound: bigint;
  /** Per-token NAV in feed units; already includes the stock multiplier. */
  readonly answer: bigint;
  readonly priceDecimals: number;
  /** The feed's updatedAt (unix seconds). Carried unchanged through caches and replays. */
  readonly sourceTimestamp: number;
  /** Registry multiplier, WAD-scaled. Shown for provenance only; never applied to the NAV again. */
  readonly multiplierWad: bigint;
  readonly paused: boolean;
  readonly blockNumber: bigint;
  readonly blockTimestamp: number;
  /** When this service made the read (unix seconds). */
  readonly observedAt: number;
}

export type SkipReason =
  | "paused"
  | "missing_timestamp"
  | "non_positive_price"
  | "incomplete_round"
  | "future_dated"
  | "stale"
  | "closed_session"
  | "chain_time_skew";

export interface Assessment {
  readonly decision: "proceed" | "skip";
  readonly reasons: readonly SkipReason[];
  /** Seconds between the source timestamp and the assessment time; negative if future-dated. */
  readonly sourceAgeSec: number;
  readonly assessedAt: number;
  readonly fixture: boolean;
}
