import {
  BASE_MAINNET_CHAIN_ID,
  DEFAULT_POLICY,
  PINNED_STOCK,
  createFeedClient,
  observeAndSign,
  readPinnedStock,
  type CatalogReference,
  type FeedReading,
  type ObservationBinding,
  type ObservationPolicy,
  type ObservationRecord,
} from "@agent-bank/market-data";
import type { LocalAccount } from "viem";

export type MarketMode = "live" | "fixture:stale";

export type MarketQuote =
  | {
      readonly kind: "observed";
      readonly mode: MarketMode;
      readonly record: ObservationRecord;
      readonly catalogReference: CatalogReference | undefined;
      readonly policy: ObservationPolicy;
    }
  | { readonly kind: "unavailable"; readonly mode: MarketMode; readonly reason: string; readonly policy: ObservationPolicy };

export interface MarketData {
  /** Read (or replay) the pinned stock and sign an observation for this binding if, and only if, it passes. */
  observe(binding: ObservationBinding, mode: MarketMode): Promise<MarketQuote>;
}

/**
 * Synthetic stale TSLAc reading for the judge's skip demonstration. It is labelled as playback, its source
 * timestamp is fixed (never refreshed), and observeAndSign refuses to sign any fixture.
 */
export const STALE_FIXTURE: FeedReading = {
  source: "fixture",
  fixtureLabel: "Playback fixture (synthetic): stale TSLAc reading, source time 2026-12-01 21:00:12 UTC",
  sourceChainId: BASE_MAINNET_CHAIN_ID,
  symbol: PINNED_STOCK.symbol,
  token: PINNED_STOCK.token,
  feed: PINNED_STOCK.feed,
  roundId: 1_000n,
  answeredInRound: 1_000n,
  answer: 40_588_400_000n,
  priceDecimals: 8,
  sourceTimestamp: 1_796_158_812,
  multiplierWad: 1_000_000_000_000_000_000n,
  paused: false,
  blockNumber: 1n,
  blockTimestamp: 1_796_158_813,
  observedAt: 1_796_158_815,
};

export interface LiveMarketOptions {
  readonly mainnetRpcUrl: string;
  readonly signer: LocalAccount | undefined;
  readonly ttlSec: number;
  /** Rehearsal override. The live demo keeps the New York session check. */
  readonly alwaysOpen: boolean;
  readonly allowFixtures: boolean;
  readonly nowSec?: () => number;
  readonly fetchFn?: typeof fetch;
  /** Operator log for failed live reads; the agent only ever sees the skip reason. */
  readonly log?: (line: string) => void;
}

export function marketPolicy(alwaysOpen: boolean): ObservationPolicy {
  return { ...DEFAULT_POLICY, session: { ...DEFAULT_POLICY.session, alwaysOpen } };
}

export function createMarketData(opts: LiveMarketOptions): MarketData {
  const nowSec = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const policy = marketPolicy(opts.alwaysOpen);
  const client = createFeedClient(opts.mainnetRpcUrl);
  const signer = opts.signer ? { signer: opts.signer } : {};

  return {
    async observe(binding, mode) {
      if (mode === "fixture:stale") {
        if (!opts.allowFixtures) return { kind: "unavailable", mode, reason: "fixtures_disabled", policy };
        const record = await observeAndSign({ reading: STALE_FIXTURE, binding, policy, nowSec: nowSec(), ttlSec: opts.ttlSec, ...signer });
        return { kind: "observed", mode, record, catalogReference: undefined, policy };
      }
      let read;
      try {
        read = await readPinnedStock({ pinned: PINNED_STOCK, fetchFn: opts.fetchFn ?? fetch, client, now: nowSec });
      } catch (err) {
        // Absence of data is a normal product state: the request is skipped, never debited. The cause goes to the
        // operator log with URLs removed (a keyed RPC URL must not reach logs either).
        const detail = err instanceof Error ? `${err.name}: ${err.message.split("\n")[0]}` : String(err);
        opts.log?.(`live market read failed: ${detail.replace(/https?:\/\/\S+/g, "<url>")}`);
        return { kind: "unavailable", mode, reason: "source_unavailable", policy };
      }
      if (!read.ok) return { kind: "unavailable", mode, reason: read.reason, policy };
      const record = await observeAndSign({ reading: read.reading, binding, policy, nowSec: nowSec(), ttlSec: opts.ttlSec, ...signer });
      return { kind: "observed", mode, record, catalogReference: read.catalogReference, policy };
    },
  };
}
