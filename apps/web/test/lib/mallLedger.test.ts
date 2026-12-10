import type { PaperFillView } from "@agent-bank/sdk";
import { describe, expect, it } from "vitest";
import { lastMove, ledgerRow, scoutCards, shopStats, storyHolder, storyWeek } from "../../src/lib/mallLedger";
import { DEMO_BEATS, planBeats, type MallBeat } from "../../src/lib/mallScript";
import { NOW, SIGNER, makePlan, makeRequest, makeStatement } from "../fixtures";

const SIGNER_B = "0x9999999999999999999999999999999999999999";
const atlas = { signer: SIGNER, handle: "atlas", displayName: "Atlas" };
const bolt = { signer: SIGNER_B, handle: null, displayName: null };

const fill = (symbol: string, display: string): PaperFillView => ({
  simulated: true,
  label: "Simulated stock purchase",
  symbol,
  quantity: "1",
  decimals: 6,
  display,
  priceDisplay: "$1.00",
  spend: "1",
});

function statement() {
  return makeStatement({
    plans: [makePlan({ agent: bolt, weeklyCap: "20000000", spentThisPeriod: "12000000", remaining: "8000000" })],
    requests: [
      makeRequest({ id: "r1", amount: "12000000", status: "confirmed", paperFill: fill("TSLAc", "0.0295"), agent: atlas, createdAt: NOW - 60 }),
      makeRequest({ id: "r2", amount: "3000000", status: "confirmed", paperFill: fill("NVDAc", "0.02"), agent: atlas, createdAt: NOW - 50 }),
      makeRequest({ id: "r3", status: "refused", blockedBy: "policy", agent: bolt, createdAt: NOW - 40 }),
    ],
    receipts: [],
    mandateEvents: [],
  });
}

describe("scoutCards", () => {
  it("gives the plan's agent the week's real figures and names the agent it replaced", () => {
    const cards = scoutCards(statement(), "1");
    expect(cards.a).toEqual({ name: "@atlas", isAgent: false });
    expect(cards.b).toEqual({
      name: "0x9999…9999",
      isAgent: true,
      week: { cap: "20000000", spent: "12000000", left: "8000000" },
    });
  });
});

describe("ledgerRow", () => {
  const names = { a: "@atlas", b: "@bolt" };

  it("lists a buy with the money out and the stock in", () => {
    const buy = planBeats(statement(), "1")[0];
    expect(buy && ledgerRow(buy, names, "step")).toMatchObject({
      who: "@atlas",
      what: "Bought TSLAc",
      amount: "−12.00 USDC",
      gain: "+0.0295 TSLAc",
      tone: "spent",
    });
  });

  it("lists refusals, holds and handovers without an amount", () => {
    const [, , handover, refused, skipped] = DEMO_BEATS;
    expect(refused && ledgerRow(refused, names, "step")).toMatchObject({ who: "@bolt", what: "Refused", amount: null, tone: "refused", when: "#4" });
    expect(skipped && ledgerRow(skipped, names, "step")).toMatchObject({ what: "Held back", tone: "held" });
    expect(handover && ledgerRow(handover, names, "step")).toMatchObject({ who: "@atlas → @bolt", what: "Handed over", amount: null });
  });

  it("stamps live rows with the clock time", () => {
    const buy = planBeats(statement(), "1")[0];
    expect(buy && ledgerRow(buy, names, "time").when).toMatch(/^\d{1,2}:\d{2}/);
  });
});

describe("shopStats", () => {
  it("counts the buys and money spent at one shop, and its latest trade", () => {
    const beats = planBeats(statement(), "1");
    expect(shopStats(beats, "TSLAc")).toMatchObject({ symbol: "TSLAc", buys: 1, spent: "12000000" });
    expect(shopStats(beats, "NVDAc").last?.key).toBe("request:r2");
    expect(shopStats(beats, "AAPLc")).toEqual({ symbol: "AAPLc", buys: 0, spent: "0", last: null });
  });

  it("matches a bridged ticker to the shop of the same stock", () => {
    const bridged = { ...DEMO_BEATS[1], fill: { symbol: "bTSLA", display: "1" } } as MallBeat;
    expect(shopStats([bridged], "TSLAc").buys).toBe(1);
  });
});

describe("storyWeek", () => {
  it("adds up what the beats so far spent against the cap, never below zero left", () => {
    expect(storyWeek(DEMO_BEATS.slice(0, 2), "20000000")).toEqual({ cap: "20000000", spent: "12000000", left: "8000000" });
    expect(storyWeek(DEMO_BEATS, "20000000")).toEqual({ cap: "20000000", spent: "20000000", left: "0" });
    expect(storyWeek(DEMO_BEATS, "5000000").left).toBe("0");
  });
});

describe("lastMove", () => {
  it("finds a Scout's latest beat, handovers included", () => {
    expect(lastMove(DEMO_BEATS, "a")?.key).toBe("demo:7");
    expect(lastMove(DEMO_BEATS.slice(0, 3), "b")?.key).toBe("demo:3");
    expect(lastMove([], "a")).toBeNull();
  });
});

describe("storyHolder", () => {
  it("follows the plan from the Scout it was made for to the one it was handed to", () => {
    expect(storyHolder([])).toBeNull();
    expect(storyHolder(DEMO_BEATS.slice(0, 2))).toBe("a");
    expect(storyHolder(DEMO_BEATS)).toBe("b");
  });
});
