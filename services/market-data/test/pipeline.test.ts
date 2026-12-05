import { describe, expect, it, vi } from "vitest";
import { readPinnedStock } from "../src/pipeline.js";
import type { FeedClient } from "../src/feed.js";
import { TSLA_ANSWER, TSLA_FEED, TSLA_ROUND, TSLA_TOKEN, TSLA_UPDATED_AT } from "./fixtures.js";

const PINNED = { symbol: "TSLAc", token: TSLA_TOKEN, feed: TSLA_FEED };
const TSLA = { contract_address: TSLA_TOKEN, symbol: "TSLAc", name: "Tesla Inc.", decimals: 8, multiplier: 1, nav_price: 405.884, nav_price_updated_at: "2026-12-04T23:10:36Z" };

function api(feeds: unknown[]): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = String(input);
    const body = url.includes("nav-feeds") ? { nav_feeds: feeds } : { tokens: [TSLA] };
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

const client: FeedClient = {
  getChainId: async () => 8453,
  getBlock: async () => ({ number: 1n, timestamp: BigInt(TSLA_UPDATED_AT + 50) }),
  readContract: async (call) =>
    ({
      latestRoundData: [TSLA_ROUND, TSLA_ANSWER, 0n, BigInt(TSLA_UPDATED_AT), TSLA_ROUND],
      decimals: 8,
      getOracleParams: [10n ** 18n, false],
    })[call.functionName],
};

describe("readPinnedStock", () => {
  it("resolves the pinned stock through the official mapping and reads it on chain", async () => {
    const result = await readPinnedStock({
      pinned: PINNED,
      fetchFn: api([{ contract_address: TSLA_TOKEN, nav_feed_address: TSLA_FEED }]),
      client,
      now: () => TSLA_UPDATED_AT + 60,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reading.answer).toBe(TSLA_ANSWER);
    // The HTTP reference is kept as a separate fact from the on-chain reading.
    expect(result.catalogReference).toEqual({ navPrice: 405.884, navPriceUpdatedAt: "2026-12-04T23:10:36Z", multiplier: 1, pausedFeatures: [] });
  });

  it("skips with missing_mapping and never reads the chain when the feed is unmapped", async () => {
    const spy = vi.fn(client.readContract);
    const result = await readPinnedStock({ pinned: PINNED, fetchFn: api([]), client: { ...client, readContract: spy }, now: () => 0 });
    expect(result).toEqual({ ok: false, reason: "missing_mapping" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("skips with feed_mismatch when the official mapping moved", async () => {
    const result = await readPinnedStock({
      pinned: PINNED,
      fetchFn: api([{ contract_address: TSLA_TOKEN, nav_feed_address: "0x000000000000000000000000000000000000dEaD" }]),
      client,
      now: () => 0,
    });
    expect(result).toEqual({ ok: false, reason: "feed_mismatch" });
  });
});
