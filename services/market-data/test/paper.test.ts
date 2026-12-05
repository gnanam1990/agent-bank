import { describe, expect, it } from "vitest";
import { formatFixed, paperFill } from "../src/paper.js";
import { liveReading } from "./fixtures.js";

describe("D04 paper quantity uses the per-token NAV only", () => {
  it("12 units at 4 per token is exactly 3 tokens, even with a multiplier of 2", () => {
    const reading = liveReading({ answer: 4n * 10n ** 8n, multiplierWad: 2n * 10n ** 18n });
    const fill = paperFill({ reading, spendBaseUnits: 12_000_000n, spendDecimals: 6, tokenDecimals: 8 });
    expect(fill.quantity).toBe(3n * 10n ** 8n);
    expect(fill.decimals).toBe(8);
    expect(fill.exact).toBe(true);
    expect(fill.simulated).toBe(true);
  });

  it("keeps full precision and flags an inexact result", () => {
    // 12 USDC at 405.884 per TSLAc = 0.029565097...
    const fill = paperFill({ reading: liveReading(), spendBaseUnits: 12_000_000n, spendDecimals: 6, tokenDecimals: 8 });
    expect(fill.quantity).toBe(2_956_509n);
    expect(fill.exact).toBe(false);
  });

  it("refuses a non-positive price or spend", () => {
    expect(() =>
      paperFill({ reading: liveReading({ answer: 0n }), spendBaseUnits: 1n, spendDecimals: 6, tokenDecimals: 8 }),
    ).toThrow(/price/);
    expect(() =>
      paperFill({ reading: liveReading(), spendBaseUnits: 0n, spendDecimals: 6, tokenDecimals: 8 }),
    ).toThrow(/spend/);
  });
});

describe("display rounding", () => {
  it("rounds half up only when formatting", () => {
    expect(formatFixed(2_956_509n, 8, 4)).toBe("0.0296");
    expect(formatFixed(2_950_000n, 8, 4)).toBe("0.0295");
    expect(formatFixed(2_955_000n, 8, 4)).toBe("0.0296");
    expect(formatFixed(300_000_000n, 8, 2)).toBe("3.00");
    expect(formatFixed(40588400000n, 8, 3)).toBe("405.884");
    expect(formatFixed(-150n, 2, 1)).toBe("-1.5");
    expect(formatFixed(7n, 0, 0)).toBe("7");
  });
});
