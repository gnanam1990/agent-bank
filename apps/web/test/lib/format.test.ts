import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatDuration,
  formatRelative,
  formatTestUsdc,
  formatUnits,
  formatUsdc,
  initials,
  nowSec,
  parseUsdcInput,
  shortAddress,
} from "../../src/lib/format";

describe("formatUnits / formatUsdc", () => {
  it("formats whole USDC amounts with two decimals", () => {
    expect(formatUsdc("8000000")).toBe("8.00");
    expect(formatUsdc("20000000")).toBe("20.00");
    expect(formatUsdc(0n)).toBe("0.00");
  });

  it("keeps significant fraction digits exactly, without rounding", () => {
    expect(formatUsdc("1500000")).toBe("1.50");
    expect(formatUsdc("1234567")).toBe("1.234567");
    expect(formatUsdc("1")).toBe("0.000001");
  });

  it("adds thousands separators and handles negatives", () => {
    expect(formatUsdc("1250000000")).toBe("1,250.00");
    expect(formatUnits(-1500000n, 6)).toBe("-1.50");
  });

  it("works for other decimal counts", () => {
    expect(formatUnits("12345", 2)).toBe("123.45");
    expect(formatUnits("5", 0)).toBe("5.00");
  });

  it("names the unit for display", () => {
    expect(formatTestUsdc("8000000")).toBe("8.00 test USDC");
  });
});

describe("parseUsdcInput", () => {
  it("parses whole and fractional amounts into base units", () => {
    expect(parseUsdcInput("20")).toEqual({ ok: true, value: "20000000" });
    expect(parseUsdcInput(" 20.5 ")).toEqual({ ok: true, value: "20500000" });
    expect(parseUsdcInput("0.000001")).toEqual({ ok: true, value: "1" });
  });

  it("rejects malformed, zero, too precise and too large amounts", () => {
    expect(parseUsdcInput("abc").ok).toBe(false);
    expect(parseUsdcInput("-1").ok).toBe(false);
    expect(parseUsdcInput("01").ok).toBe(false);
    expect(parseUsdcInput("0")).toEqual({ ok: false, error: "Enter an amount greater than zero." });
    expect(parseUsdcInput("1.0000001")).toEqual({ ok: false, error: "Use at most 6 decimal places." });
    expect(parseUsdcInput("1234567890123")).toEqual({ ok: false, error: "That amount is too large." });
  });
});

describe("shortAddress", () => {
  it("shortens long addresses and leaves short strings alone", () => {
    expect(shortAddress("0x1234567890abcdef1234567890abcdef12345678")).toBe("0x1234…5678");
    expect(shortAddress("0x1234")).toBe("0x1234");
  });
});

describe("formatRelative", () => {
  it("describes past and future times in the largest whole unit", () => {
    expect(formatRelative(1000, 1000)).toBe("now");
    expect(formatRelative(970, 1000)).toBe("30 seconds ago");
    expect(formatRelative(1000 + 300, 1000)).toBe("in 5 minutes");
    expect(formatRelative(1000 - 7200, 1000)).toBe("2 hours ago");
    expect(formatRelative(1000 + 3 * 86_400, 1000)).toBe("in 3 days");
    expect(formatRelative(1000 - 86_400, 1000)).toBe("yesterday");
  });
});

describe("formatDuration", () => {
  it("picks seconds, minutes, hours or days", () => {
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(900)).toBe("15 min");
    expect(formatDuration(7_200)).toBe("2.0 h");
    expect(formatDuration(3 * 86_400)).toBe("3.0 d");
    expect(formatDuration(-5)).toBe("0 s");
  });
});

describe("dates, initials and clock", () => {
  it("formats dates in en-US", () => {
    expect(formatDate(Date.UTC(2026, 5, 15, 12) / 1000)).toMatch(/June 1[45], 2026/);
    expect(formatDateTime(Date.UTC(2026, 5, 15, 12) / 1000)).toMatch(/Jun 1[45]/);
  });

  it("takes up to two initials", () => {
    expect(initials("Atlas Buyer Bot")).toBe("AB");
    expect(initials("atlas")).toBe("A");
    expect(initials("   ")).toBe("?");
  });

  it("returns the current unix second", () => {
    const before = Math.floor(Date.now() / 1000);
    expect(nowSec()).toBeGreaterThanOrEqual(before);
  });
});
