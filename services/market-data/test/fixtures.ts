import type { FeedReading } from "../src/types.js";
import type { ObservationBinding } from "../src/observation.js";

// Values read from Base Mainnet on 2026-12-05 for TSLAc (Coinbase TSLA NAV feed, 8 decimals).
export const TSLA_TOKEN = "0xb2000000000000000000001e800a7f5189430cD0" as const;
export const TSLA_FEED = "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4" as const;
export const TSLA_ROUND = 36893488147419105062n;
export const TSLA_ANSWER = 40588400000n; // 405.884
export const TSLA_UPDATED_AT = 1796425836; // Fri 2026-12-04 23:10:36 UTC (18:10 New York)

// Test-only key, never funded.
export const TEST_SIGNER_KEY = "0x00000000000000000000000000000000000000000000000000000000000000b5" as const;
export const PLANS_CONTRACT = "0x00000000000000000000000000000000a9e7b44c" as const;

export function liveReading(overrides: Partial<FeedReading> = {}): FeedReading {
  return {
    source: "live",
    sourceChainId: 8453,
    symbol: "TSLAc",
    token: TSLA_TOKEN,
    feed: TSLA_FEED,
    roundId: TSLA_ROUND,
    answeredInRound: TSLA_ROUND,
    answer: TSLA_ANSWER,
    priceDecimals: 8,
    sourceTimestamp: TSLA_UPDATED_AT,
    multiplierWad: 10n ** 18n,
    paused: false,
    blockNumber: 39_000_000n,
    blockTimestamp: TSLA_UPDATED_AT + 100,
    observedAt: TSLA_UPDATED_AT + 120,
    ...overrides,
  };
}

export function binding(overrides: Partial<ObservationBinding> = {}): ObservationBinding {
  return {
    plansContract: PLANS_CONTRACT,
    chainId: 84532,
    planId: 1n,
    requestId: "0x1111111111111111111111111111111111111111111111111111111111111111",
    version: 1,
    asset: TSLA_TOKEN,
    feed: TSLA_FEED,
    ...overrides,
  };
}
