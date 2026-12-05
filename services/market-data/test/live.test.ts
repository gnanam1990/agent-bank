// Live integration probe against Base Mainnet and the public Coinbase APIs.
// Skipped unless MARKET_DATA_LIVE=1; CI runs the pinned fixtures instead.
import { describe, expect, it } from "vitest";
import { PINNED_STOCK } from "../src/constants.js";
import { createFeedClient } from "../src/feed.js";
import { toJson } from "../src/json.js";
import { readPinnedStock } from "../src/pipeline.js";

describe("toJson", () => {
  it("writes integer quantities as decimal strings", () => {
    expect(JSON.parse(toJson({ a: 36893488147419105062n, b: 1 }))).toEqual({ a: "36893488147419105062", b: 1 });
  });
});

describe.skipIf(process.env.MARKET_DATA_LIVE !== "1")("live Base Mainnet read", () => {
  it("resolves TSLAc through the official mapping and reads a positive 8-decimal NAV", async () => {
    const client = createFeedClient(process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org");
    const result = await readPinnedStock({ pinned: PINNED_STOCK, fetchFn: fetch, client, now: () => Math.floor(Date.now() / 1000) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reading.priceDecimals).toBe(8);
    expect(result.reading.answer > 0n).toBe(true);
    expect(result.reading.sourceTimestamp).toBeGreaterThan(0);
    expect(result.reading.multiplierWad > 0n).toBe(true);
  }, 30_000);
});
