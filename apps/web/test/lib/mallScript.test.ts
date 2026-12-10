import { mandateEventSchema, type MandateEvent, type PaperFillView } from "@agent-bank/sdk";
import { describe, expect, it } from "vitest";
import { DEMO_BEATS, castAgents, focusPlan, newBeats, planBeats, popFor, publicActor, stageFor } from "../../src/lib/mallScript";
import { NOW, SIGNER, TX, makeObservation, makePlan, makeRequest, makeStatement } from "../fixtures";

const SIGNER_B = "0x9999999999999999999999999999999999999999";
const SIGNER_C = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const atlas = { signer: SIGNER, handle: "atlas", displayName: "Atlas" };
const bolt = { signer: SIGNER_B, handle: "bolt", displayName: "Bolt" };

const fill: PaperFillView = {
  simulated: true,
  label: "Simulated stock purchase",
  symbol: "bNVDA",
  quantity: "66620",
  decimals: 6,
  display: "0.06662",
  priceDisplay: "$180.12",
  spend: "12000000",
};

function mandate(kind: MandateEvent["kind"], blockNumber: string, oldSigner: string | null, newSigner: string | null, extra: Partial<MandateEvent> = {}): MandateEvent {
  return mandateEventSchema.parse({
    kind,
    planId: "1",
    oldSigner,
    newSigner,
    version: kind === "created" ? 1 : 2,
    txHash: `0x${blockNumber.padStart(64, "0")}`,
    blockNumber,
    confirmed: true,
    superseded: false,
    explorerUrl: `https://sepolia.basescan.org/tx/${TX}`,
    ...extra,
  });
}

// The plan's last read is block 123456 at NOW - 3; Base Sepolia makes a block every 2 seconds.
const created = mandate("created", "123000", null, SIGNER); // about NOW - 915
const handover = mandate("replaced", "123440", SIGNER, SIGNER_B); // about NOW - 35
const buyA = makeRequest({ id: "req_buy_a", amount: "12000000", status: "confirmed", paperFill: fill, agent: atlas, createdAt: NOW - 60 });
const refusedB = makeRequest({
  id: "req_refused_b",
  amount: "10000000",
  status: "refused",
  blockedBy: "policy",
  reason: "over_cap",
  requested: "10000000",
  available: "8000000",
  agent: bolt,
  createdAt: NOW - 20,
});
const skippedB = makeRequest({ id: "req_skip_b", status: "skipped", blockedBy: "market_data", observation: makeObservation(), agent: bolt, createdAt: NOW - 10 });

function story() {
  return makeStatement({
    plans: [makePlan({ agent: bolt, version: 2 })],
    requests: [skippedB, refusedB, buyA],
    receipts: [],
    mandateEvents: [handover, created],
  });
}

describe("focusPlan", () => {
  it("shows the newest plan that is still active", () => {
    const old = makePlan({ planId: "1" });
    const newer = makePlan({ planId: "3" });
    const revoked = makePlan({ planId: "4", revoked: true });
    expect(focusPlan(makeStatement({ plans: [old, revoked, newer] }))?.planId).toBe("3");
  });

  it("falls back to the newest revoked plan, and to nothing without plans", () => {
    const revoked = [makePlan({ planId: "2", revoked: true }), makePlan({ planId: "5", revoked: true })];
    expect(focusPlan(makeStatement({ plans: revoked }))?.planId).toBe("5");
    expect(focusPlan(makeStatement({ plans: [] }))).toBeNull();
  });
});

describe("castAgents", () => {
  it("casts the plan's first agent as Scout A and the next as Scout B, in order of appearance", () => {
    const cast = castAgents(story(), "1");
    expect(cast.get(SIGNER.toLowerCase())).toBe("a");
    expect(cast.get(SIGNER_B.toLowerCase())).toBe("b");
  });

  it("alternates the two Scouts for a third agent and ignores other plans", () => {
    const third = mandate("replaced", "123450", SIGNER_B, SIGNER_C);
    const otherPlan = makeRequest({ id: "req_other", planId: "9", agent: { signer: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", handle: "x", displayName: "X" } });
    const cast = castAgents(makeStatement({ requests: [otherPlan], mandateEvents: [created, handover, third] }), "1");
    expect(cast.get(SIGNER_C.toLowerCase())).toBe("a");
    expect(cast.has("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")).toBe(false);
  });
});

describe("planBeats", () => {
  it("tells the plan's story in the order it happened, across requests and on-chain events", () => {
    const beats = planBeats(story(), "1");
    expect(beats.map((b) => b.kind)).toEqual(["arrive", "buy", "handover", "refused", "skipped"]);
    expect(beats.map((b) => b.label)).toEqual([
      "Plan created for @atlas",
      "@atlas bought 0.06662 bNVDA for 12.00 test USDC (simulated)",
      "Plan handed over from @atlas to @bolt",
      "@bolt was refused: asked 10.00 test USDC, 8.00 test USDC left this week",
      "@bolt held back: market data failed the check (source is older than 15 minutes)",
    ]);
  });

  it("names which Scout acts in each beat", () => {
    const [arrive, buy, pass, refused, skipped] = planBeats(story(), "1");
    expect(arrive).toMatchObject({ kind: "arrive", actor: "a" });
    expect(buy).toMatchObject({ kind: "buy", actor: "a" });
    expect(pass).toMatchObject({ kind: "handover", from: "a", to: "b" });
    expect(refused).toMatchObject({ kind: "refused", actor: "b" });
    expect(skipped).toMatchObject({ kind: "skipped", actor: "b" });
  });

  it("plays a revoke and leaves out pending requests, superseded events and other plans", () => {
    const statement = makeStatement({
      plans: [makePlan({ revoked: true })],
      requests: [makeRequest({ id: "req_pending", status: "submitted" }), makeRequest({ id: "req_other", planId: "2", status: "confirmed", paperFill: fill })],
      receipts: [],
      mandateEvents: [created, mandate("revoked", "123450", SIGNER, null), mandate("replaced", "123300", SIGNER, SIGNER_B, { superseded: true })],
    });
    const beats = planBeats(statement, "1");
    expect(beats.map((b) => b.kind)).toEqual(["arrive", "revoked"]);
    expect(beats[1]).toMatchObject({ actor: "a", label: "Plan revoked: no agent can spend from it" });
  });

  it("explains a refusal or revert without amounts when the bank gives none", () => {
    const statement = makeStatement({
      requests: [
        makeRequest({ id: "req_r", status: "refused", blockedBy: "policy", message: "Agent is no longer on this plan.", createdAt: NOW - 30 }),
        makeRequest({ id: "req_v", status: "reverted", blockedBy: "chain", createdAt: NOW - 20 }),
      ],
      receipts: [],
    });
    expect(planBeats(statement, "1").map((b) => b.label)).toEqual([
      "@atlas was refused: Agent is no longer on this plan.",
      "@atlas was refused: the chain reverted the spend",
    ]);
  });

  it("notes what each beat did to the plan's money, for the ledger and the pop-ups", () => {
    expect(planBeats(story(), "1").map((b) => b.note)).toEqual([
      { tone: "plan", amount: null },
      { tone: "spent", amount: "12000000" },
      { tone: "plan", amount: null },
      { tone: "refused", amount: null },
      { tone: "held", amount: null },
    ]);
  });

  it("gives every beat a stable key so a replay never repeats one", () => {
    const keys = planBeats(story(), "1").map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(planBeats(story(), "1").map((b) => b.key)).toEqual(keys);
  });
});

describe("newBeats", () => {
  it("returns only beats not seen before, in story order", () => {
    const beats = planBeats(story(), "1");
    const seen = new Set(beats.slice(0, 3).map((b) => b.key));
    expect(newBeats(beats, seen).map((b) => b.kind)).toEqual(["refused", "skipped"]);
    expect(newBeats(beats, new Set(beats.map((b) => b.key)))).toEqual([]);
  });
});

describe("stageFor", () => {
  it("puts the glow under the plan's current agent, and nowhere once revoked", () => {
    const statement = story();
    const cast = castAgents(statement, "1");
    expect(stageFor(makePlan({ agent: bolt }), cast)).toEqual({ holder: "b", revoked: false });
    expect(stageFor(makePlan({ agent: bolt, revoked: true }), cast)).toEqual({ holder: null, revoked: true });
  });

  it("casts an agent the history never mentioned as Scout A", () => {
    expect(stageFor(makePlan(), new Map())).toEqual({ holder: "a", revoked: false });
  });
});

describe("DEMO_BEATS", () => {
  it("acts out the judge walkthrough: A spends 12, handover, B refused 10, stale skip, B spends 8, A refused", () => {
    expect(DEMO_BEATS.map((b) => b.kind)).toEqual(["arrive", "buy", "handover", "refused", "skipped", "buy", "refused"]);
    expect(DEMO_BEATS.map((b) => ("actor" in b ? b.actor : `${b.from}>${b.to}`))).toEqual(["a", "a", "a>b", "b", "b", "b", "a"]);
    expect(new Set(DEMO_BEATS.map((b) => b.key)).size).toBe(DEMO_BEATS.length);
  });
});

describe("popFor", () => {
  it("floats the amount spent over a buy, and a word over a refusal or a hold", () => {
    const [arrive, buy, , refused, skipped] = planBeats(story(), "1");
    expect(buy && popFor(buy)).toEqual({ text: "−12.00 USDC", tone: "spent" });
    expect(refused && popFor(refused)).toEqual({ text: "Refused", tone: "refused" });
    expect(skipped && popFor(skipped)).toEqual({ text: "Held back", tone: "held" });
    expect(arrive && popFor(arrive)).toBeNull();
  });

  it("names no amount for a buy whose amount the bank did not give", () => {
    const beat = { key: "k", at: 1, kind: "buy", actor: "a", label: "x", note: { tone: "spent", amount: null } } as const;
    expect(popFor(beat)).toEqual({ text: "Bought", tone: "spent" });
  });
});

describe("DEMO_BEATS notes", () => {
  it("spends the demo plan's whole 20 USDC across its two buys", () => {
    const spent = DEMO_BEATS.flatMap((b) => (b.note.tone === "spent" && b.note.amount ? [BigInt(b.note.amount)] : []));
    expect(spent).toEqual([12_000_000n, 8_000_000n]);
  });
});

describe("publicActor", () => {
  it("always gives the same agent the same Scout", () => {
    expect(publicActor("atlas")).toBe(publicActor("atlas"));
    expect(["a", "b"]).toContain(publicActor("bolt"));
    expect(new Set(["atlas", "bolt", "nova", "scout-a", "scout-b", "kite"].map(publicActor)).size).toBe(2);
  });
});
