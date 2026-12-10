import { describe, expect, it } from "vitest";
import { HERO_SHOP, MALL_STOCKS, shopFor, stockKey } from "../../src/mall/shops";

describe("stockKey", () => {
  it("reads Coinbase (TSLAc) and bridged (bNVDA) tickers as the same stock", () => {
    expect(stockKey("TSLAc")).toBe("TSLA");
    expect(stockKey("bNVDA")).toBe("NVDA");
    expect(stockKey("nvdac")).toBe("NVDA");
  });
});

describe("shopFor", () => {
  it("sends a TSLAc buy to the hero shop, front right, by the gate", () => {
    expect(shopFor("TSLAc")).toBe(HERO_SHOP);
    expect(HERO_SHOP).toMatchObject({ tag: "shop_0_1_0", symbol: "TSLAc", stand: { x: expect.closeTo(3.15), z: expect.closeTo(-2.6) }, face: Math.PI / 2 });
  });

  it("sends other stocks to their own ground-floor shop, on either side of the corridor", () => {
    expect(shopFor("NVDAc")).toMatchObject({ tag: "shop_0_1_4", stand: { x: expect.closeTo(3.15), z: expect.closeTo(-21) } });
    expect(shopFor("bNVDA")?.tag).toBe("shop_0_1_4");
    const meta = shopFor("METAc");
    expect(meta).toMatchObject({ tag: "shop_0_-1_0", stand: { x: expect.closeTo(-3.15), z: expect.closeTo(-2.6) }, face: -Math.PI / 2 });
    expect(meta?.inside.x).toBeLessThan(-4.4);
  });

  it("has one shop for every stock the mall sells, and none for a stock it does not", () => {
    expect(new Set(MALL_STOCKS.map((s) => shopFor(s)?.tag)).size).toBe(MALL_STOCKS.length);
    expect(shopFor("XYZc")).toBeNull();
  });
});
