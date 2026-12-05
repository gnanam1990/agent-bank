import type { Address } from "viem";
import { fetchCatalog, fetchNavFeeds, resolveMappedStock } from "./catalog.js";
import { readFeed, type FeedClient } from "./feed.js";
import type { FeedReading } from "./types.js";

export interface PinnedStock {
  readonly symbol: string;
  readonly token: Address;
  readonly feed: Address;
}

/** The catalog's HTTP reference values, kept apart from the on-chain reading they may disagree with. */
export interface CatalogReference {
  readonly navPrice?: number;
  readonly navPriceUpdatedAt?: string;
  readonly multiplier: number;
  /** B20 token-level pauses (transfer, mint, burn, seize). Informational: the price gate is the registry pause. */
  readonly pausedFeatures: readonly number[];
}

export type PinnedReadResult =
  | { readonly ok: true; readonly reading: FeedReading; readonly catalogReference: CatalogReference }
  | { readonly ok: false; readonly reason: "missing_mapping" | "not_in_catalog" | "feed_mismatch" };

/** Confirm the pinned stock against the official catalog and feed mapping, then read it on chain. */
export async function readPinnedStock(input: {
  readonly pinned: PinnedStock;
  readonly fetchFn: typeof fetch;
  readonly client: FeedClient;
  readonly now: () => number;
}): Promise<PinnedReadResult> {
  const [catalog, feeds] = await Promise.all([fetchCatalog(input.fetchFn), fetchNavFeeds(input.fetchFn)]);
  const resolved = resolveMappedStock({ catalog, feeds, token: input.pinned.token, expectedFeed: input.pinned.feed });
  if (!resolved.ok) return resolved;
  const { stock } = resolved;
  const reading = await readFeed(input.client, { token: stock.token, feed: stock.feed, symbol: stock.symbol }, input.now);
  return {
    ok: true,
    reading,
    catalogReference: {
      ...(stock.navPrice !== undefined ? { navPrice: stock.navPrice } : {}),
      ...(stock.navPriceUpdatedAt !== undefined ? { navPriceUpdatedAt: stock.navPriceUpdatedAt } : {}),
      multiplier: stock.multiplier,
      pausedFeatures: stock.pausedFeatures,
    },
  };
}
