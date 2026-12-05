import type { MandateEvent, PendingAction } from "@agent-bank/sdk";
import { describe, expect, it } from "vitest";
import {
  actionChip,
  actionLabel,
  agentLabel,
  blockedByLabel,
  byBlockDesc,
  hasPendingWork,
  isOpenAction,
  mandateLabel,
  newestFirst,
  planMeter,
  receiptChip,
  requestChip,
} from "../../src/lib/timeline";
import { makePlan, makeReceipt, makeRequest, makeStatement, SIGNER, TX } from "../fixtures";

const action = (status: PendingAction["status"]): PendingAction => ({
  id: "act_1",
  kind: "handover",
  status,
  newSigner: SIGNER,
  txHash: null,
  createdAt: 1,
});

const mandate = (overrides: Partial<MandateEvent> = {}): MandateEvent => ({
  kind: "created",
  planId: "1",
  oldSigner: null,
  newSigner: SIGNER,
  version: 1,
  txHash: TX,
  blockNumber: "10",
  confirmed: true,
  superseded: false,
  explorerUrl: "https://sepolia.basescan.org/tx/0x",
  ...overrides,
});

describe("chips and labels", () => {
  it("maps request statuses to confirmed / refused / skipped / pending", () => {
    expect(requestChip("confirmed")).toEqual({ label: "Confirmed", tone: "success" });
    expect(requestChip("refused")).toEqual({ label: "Refused", tone: "danger" });
    expect(requestChip("skipped")).toEqual({ label: "Skipped", tone: "warning" });
    expect(requestChip("reverted")).toEqual({ label: "Reverted", tone: "danger" });
    for (const status of ["received", "submitted", "pending_reconciliation"] as const) {
      expect(requestChip(status).label).toBe("Pending");
    }
  });

  it("maps owner action statuses", () => {
    expect(actionChip("prepared").label).toBe("Awaiting your signature");
    expect(actionChip("submitted").tone).toBe("pending");
    expect(actionChip("confirmed").tone).toBe("success");
    expect(actionChip("failed").tone).toBe("danger");
    expect(actionChip("cancelled").tone).toBe("neutral");
    expect(actionLabel("handover")).toBe("Hand over to another agent");
    expect(actionLabel("revoke")).toBe("Revoke plan");
  });

  it("labels receipts, blockers, mandates and agents", () => {
    expect(receiptChip({ confirmed: true, superseded: false }).label).toBe("Confirmed");
    expect(receiptChip({ confirmed: false, superseded: false }).label).toBe("Confirming");
    expect(receiptChip({ confirmed: true, superseded: true }).label).toBe("Superseded");
    expect(blockedByLabel("market_data")).toBe("Market data");
    expect(blockedByLabel("policy")).toBe("Plan policy");
    expect(blockedByLabel(null)).toBeNull();
    expect(mandateLabel("replaced")).toBe("Agent handed over");
    expect(agentLabel({ signer: SIGNER, handle: "atlas", displayName: "Atlas" })).toBe("@atlas");
    expect(agentLabel({ signer: SIGNER, handle: null, displayName: null })).toBe("Unregistered signer");
  });
});

describe("ordering", () => {
  it("sorts newest first without mutating the input", () => {
    const items = [{ createdAt: 1 }, { createdAt: 3 }, { createdAt: 2 }];
    expect(newestFirst(items).map((i) => i.createdAt)).toEqual([3, 2, 1]);
    expect(items.map((i) => i.createdAt)).toEqual([1, 3, 2]);
  });

  it("sorts by block number descending", () => {
    const items = [{ blockNumber: "9" }, { blockNumber: "100" }, { blockNumber: "100" }, { blockNumber: "10" }];
    expect(byBlockDesc(items).map((i) => i.blockNumber)).toEqual(["100", "100", "10", "9"]);
  });
});

describe("hasPendingWork", () => {
  it("is false when everything is settled", () => {
    expect(hasPendingWork(makeStatement())).toBe(false);
  });

  it("is true for open owner actions, pending requests, unconfirmed receipts or mandates", () => {
    expect(hasPendingWork(makeStatement({ plans: [makePlan({ pendingActions: [action("submitted")] })] }))).toBe(true);
    expect(hasPendingWork(makeStatement({ requests: [makeRequest({ status: "pending_reconciliation" })] }))).toBe(true);
    expect(hasPendingWork(makeStatement({ receipts: [makeReceipt({ confirmed: false })] }))).toBe(true);
    expect(hasPendingWork(makeStatement({ mandateEvents: [mandate({ confirmed: false })] }))).toBe(true);
    expect(hasPendingWork(makeStatement({ receipts: [makeReceipt({ confirmed: false, superseded: true })] }))).toBe(false);
  });

  it("knows which actions are open", () => {
    expect(isOpenAction(action("prepared"))).toBe(true);
    expect(isOpenAction(action("confirmed"))).toBe(false);
  });
});

describe("planMeter", () => {
  it("returns the share of the cap left", () => {
    expect(planMeter({ remaining: "8000000", weeklyCap: "20000000" })).toEqual({ fractionLeft: 0.4, exhausted: false });
    expect(planMeter({ remaining: "0", weeklyCap: "20000000" })).toEqual({ fractionLeft: 0, exhausted: true });
  });

  it("clamps above the cap and handles a zero cap", () => {
    expect(planMeter({ remaining: "30000000", weeklyCap: "20000000" }).fractionLeft).toBe(1);
    expect(planMeter({ remaining: "0", weeklyCap: "0" })).toEqual({ fractionLeft: 0, exhausted: true });
  });
});
