import { describe, expect, it, vi } from "vitest";
import { fetchCatalog, fetchNavFeeds, resolveMappedStock, CatalogError } from "../src/catalog.js";
import { TSLA_FEED, TSLA_TOKEN } from "./fixtures.js";

const TSLA_RECORD = {
  contract_address: TSLA_TOKEN,
  symbol: "TSLAc",
  name: "Tesla Inc.",
  decimals: 8,
  multiplier: 1,
  nav_price: 405.884,
  nav_price_updated_at: "2026-12-04T23:10:36Z",
};
const RKT_RECORD = { contract_address: "0xb200000000000000000000000000000000000001", symbol: "RKTc", name: "Rocket", decimals: 8 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("fetchCatalog", () => {
  it("follows next_page_token until the last page", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ tokens: [TSLA_RECORD], next_page_token: "p2" }))
      .mockResolvedValueOnce(jsonResponse({ tokens: [RKT_RECORD] }));
    const tokens = await fetchCatalog(fetchFn);
    expect(tokens.map((t) => t.symbol)).toEqual(["TSLAc", "RKTc"]);
    expect(String(fetchFn.mock.calls[1]?.[0])).toContain("page_token=p2");
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain("page_size=500");
  });

  it("treats omitted fields as absent, not zero-valued facts", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ tokens: [RKT_RECORD] }));
    const [rkt] = await fetchCatalog(fetchFn);
    expect(rkt?.navPrice).toBeUndefined();
    expect(rkt?.navPriceUpdatedAt).toBeUndefined();
    expect(rkt?.multiplier).toBe(1);
    expect(rkt?.pausedFeatures).toEqual([]);
  });

  it("rejects a malformed payload", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ tokens: [{ symbol: 3 }] }));
    await expect(fetchCatalog(fetchFn)).rejects.toThrow(CatalogError);
  });

  it("surfaces an HTTP error with its status", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ code: 14 }, 503));
    await expect(fetchCatalog(fetchFn)).rejects.toThrow(/503/);
  });

  it("stops after a bounded number of pages", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({ tokens: [], next_page_token: "again" }),
    );
    await expect(fetchCatalog(fetchFn, { maxPages: 3 })).rejects.toThrow(/pages/);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("fetchNavFeeds", () => {
  it("parses the official token-to-feed mapping", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ nav_feeds: [{ contract_address: TSLA_TOKEN, nav_feed_address: TSLA_FEED }] }));
    expect(await fetchNavFeeds(fetchFn)).toEqual([{ token: TSLA_TOKEN, feed: TSLA_FEED }]);
  });

  it("rejects a non-address feed", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ nav_feeds: [{ contract_address: TSLA_TOKEN, nav_feed_address: "nope" }] }));
    await expect(fetchNavFeeds(fetchFn)).rejects.toThrow(CatalogError);
  });
});

describe("resolveMappedStock", () => {
  const catalog = [
    { token: TSLA_TOKEN, symbol: "TSLAc", name: "Tesla Inc.", decimals: 8, multiplier: 1, pausedFeatures: [] },
    { token: RKT_RECORD.contract_address as `0x${string}`, symbol: "RKTc", name: "Rocket", decimals: 8, multiplier: 1, pausedFeatures: [] },
  ];
  const feeds = [{ token: TSLA_TOKEN, feed: TSLA_FEED }];

  it("joins catalog and feed by address, case-insensitively", () => {
    const r = resolveMappedStock({ catalog, feeds, token: TSLA_TOKEN.toLowerCase() as `0x${string}`, expectedFeed: TSLA_FEED });
    expect(r).toEqual({ ok: true, stock: { ...catalog[0], feed: TSLA_FEED } });
  });

  it("reports a missing feed mapping as a normal state", () => {
    const r = resolveMappedStock({ catalog, feeds, token: RKT_RECORD.contract_address as `0x${string}` });
    expect(r).toEqual({ ok: false, reason: "missing_mapping" });
  });

  it("reports a token absent from the catalog", () => {
    const r = resolveMappedStock({ catalog, feeds, token: "0x000000000000000000000000000000000000bEEF" });
    expect(r).toEqual({ ok: false, reason: "not_in_catalog" });
  });

  it("refuses when the official mapping disagrees with the pinned feed", () => {
    const r = resolveMappedStock({ catalog, feeds, token: TSLA_TOKEN, expectedFeed: "0x000000000000000000000000000000000000dEaD" });
    expect(r).toEqual({ ok: false, reason: "feed_mismatch" });
  });
});
