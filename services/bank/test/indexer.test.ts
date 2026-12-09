import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Indexer, paperQuantity } from "../src/indexer.js";
import { RequestService } from "../src/requests.js";
import { receiptView, type ViewContext } from "../src/views.js";
import { FakeChain, FakeMarket, UNIT, WALLET, keys, signedRequest, tempStore, type TempStore } from "./fakes.js";

const caller = { owner: WALLET, agentId: "agt_a", signer: keys.agentA.address };
const usdc = { symbol: "USDC", decimals: 6 };

describe("Indexer", () => {
  let db: TempStore;
  let chain: FakeChain;
  let indexer: Indexer;
  let service: RequestService;
  let planId: bigint;
  let view: ViewContext;

  beforeEach(() => {
    db = tempStore();
    chain = new FakeChain();
    chain.balances.set(WALLET.toLowerCase(), 50n * UNIT);
    const nowSec = () => chain.now;
    indexer = new Indexer({ store: db.store, source: chain, startBlock: 0, confirmations: 2, reorgWindow: 64, nowSec, token: usdc });
    service = new RequestService({ store: db.store, chain, market: new FakeMarket(nowSec), receiptTimeoutMs: 1000, nowSec });
    planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    view = { store: db.store, chainId: chain.chainId, plansAddress: chain.plansAddress, explorerUrl: "https://sepolia.basescan.org", token: { address: WALLET, ...usdc } };
  });
  afterEach(() => db.cleanup());

  const spend = async (amount: bigint, key: string) => {
    const s = await signedRequest(chain, keys.agentA, planId, amount * UNIT, key);
    return (await service.submit(caller, { ...s, idempotencyKey: key, purpose: null, marketData: "live" })).row;
  };
  const events = () => db.store.listOutbox(WALLET).map((e) => JSON.parse(e.body) as { type: string; data: Record<string, unknown> });
  const spentEvents = () => db.store.listEvents({ planIds: [planId.toString()], names: ["Spent"] });

  it("waits for confirmation depth, then projects a paper fill, balanced postings and one payment.settled", async () => {
    const row = await spend(12n, "index-spend-1");
    const first = await indexer.tick();
    expect(first.inserted).toBe(2); // PlanCreated + Spent
    expect(first.confirmed).toBe(1); // only PlanCreated is two blocks deep
    expect(events().map((e) => e.type)).toEqual(["mandate.changed"]);

    chain.mine();
    expect(await indexer.tick()).toMatchObject({ inserted: 0, confirmed: 1, superseded: 0 });

    const [spent] = spentEvents();
    expect(spent?.confirmed).toBe(1);
    const fill = db.store.findPaperFill(spent!.event_key);
    expect(fill).toMatchObject({ symbol: "TSLAc", spend: "12000000", decimals: 9, quantity: "29565097" });
    const postings = db.store.listPostings(spent!.event_key);
    expect(postings).toHaveLength(4);
    expect(postings.reduce((sum, p) => sum + BigInt(p.amount), 0n)).toBe(0n);

    const receipt = receiptView(view, spent!);
    expect(receipt).toMatchObject({ amount: "12000000", confirmed: true, superseded: false, requestRef: row.id });
    expect(receipt.paperFill).toMatchObject({ label: "Simulated stock purchase", display: "0.029565", priceDisplay: "405.88" });
    expect(events().filter((e) => e.type === "payment.settled")).toHaveLength(1);

    await indexer.tick();
    await indexer.tick();
    expect(events().filter((e) => e.type === "payment.settled")).toHaveLength(1);
  });

  it("computes the paper quantity as spend over NAV, rounded down", () => {
    expect(paperQuantity(12n * UNIT, 40_588_400_000n, 6)).toBe(29_565_097n);
    expect(paperQuantity(1n, 1n, 6)).toBe(100_000_000_000n);
  });

  it("confirms the owner's prepared handover and revoke when final, and emits mandate.changed", async () => {
    const base = { owner: WALLET, plan_id: planId.toString(), tx_hash: null, created_at: chain.now, expires_at: chain.now + 600, updated_at: chain.now };
    db.store.insertOwnerAction({ ...base, id: "act_1", kind: "handover", new_signer: keys.agentB.address, expected_version: 1, status: "submitted" });
    db.store.insertOwnerAction({ ...base, id: "act_2", kind: "revoke", new_signer: null, expected_version: 2, status: "prepared" });
    chain.replaceAgent(planId, keys.agentB.address);
    chain.revoke(planId);
    chain.mine(2);
    await indexer.tick();
    expect(db.store.findOwnerAction("act_1")?.status).toBe("confirmed");
    expect(db.store.findOwnerAction("act_2")?.status).toBe("confirmed");
    expect(events().filter((e) => e.type === "mandate.changed").map((e) => e.data.change)).toEqual(["PlanCreated", "AgentReplaced", "PlanRevoked"]);
  });

  it("supersedes logs from a reorged block, records the correction and reads the new canonical logs", async () => {
    await spend(5n, "reorg-spend-1");
    chain.mine(2);
    await indexer.tick();
    const [before] = spentEvents();
    expect(before?.confirmed).toBe(1);

    chain.reorg(before!.block_number, true);
    const result = await indexer.tick();
    expect(result.superseded).toBeGreaterThanOrEqual(1);
    expect(db.store.findChainEvent(before!.event_key)?.superseded).toBe(1);
    expect(db.store.findPaperFill(before!.event_key)).toBeUndefined();
    expect(db.store.listCorrections()[0]).toMatchObject({ kind: "reorg", ref: before!.event_key });

    const live = spentEvents().filter((e) => e.superseded === 0);
    expect(live).toHaveLength(1);
    expect(live[0]!.event_key).not.toBe(before!.event_key);
    // The same logical payment, re-included: it does not notify twice.
    expect(events().filter((e) => e.type === "payment.settled")).toHaveLength(1);
  });

  it("sends a debit that left the chain back to reconciliation", async () => {
    const row = await spend(3n, "reorg-drop-01");
    chain.mine(2);
    await indexer.tick();
    const [spent] = spentEvents();
    chain.reorg(spent!.block_number, false);
    await indexer.tick();
    expect(db.store.findRequestById(row.id)).toMatchObject({ status: "pending_reconciliation", reason: "reorg" });
  });

  it("supersedes nothing when the node lags behind or cannot find a block", async () => {
    await spend(4n, "lagging-node-1");
    chain.mine(2);
    await indexer.tick();
    const [spent] = spentEvents();
    expect(spent?.confirmed).toBe(1);

    chain.lag = 3; // a load-balanced RPC answering from behind the stored block
    expect(await indexer.tick()).toMatchObject({ superseded: 0 });
    chain.lag = 0;
    chain.hiddenBlocks.add(spent!.block_number); // "block not found" for a block below head
    expect(await indexer.tick()).toMatchObject({ superseded: 0 });

    expect(db.store.findChainEvent(spent!.event_key)?.superseded).toBe(0);
    expect(db.store.findPaperFill(spent!.event_key)).toBeDefined();
    expect(db.store.listCorrections()).toHaveLength(0);
  });

  it("restores a superseded event when its block is canonical again, without notifying twice", async () => {
    await spend(6n, "restore-event-1");
    chain.mine(2);
    await indexer.tick();
    const [spent] = spentEvents();
    db.store.supersedeEvent(spent!.event_key); // as after a reorg that later reverted
    db.store.setCursor(chain.chainId, 0, chain.now);

    await indexer.tick();
    expect(db.store.findChainEvent(spent!.event_key)?.superseded).toBe(0);
    expect(db.store.findPaperFill(spent!.event_key)).toBeDefined();
    expect(db.store.listCorrections().map((c) => c.kind)).toContain("restored");
    expect(events().filter((e) => e.type === "payment.settled")).toHaveLength(1);
  });

  it("catches up to the head across consecutive ranges, within a tick budget and until told to stop", async () => {
    const small = () => new Indexer({ store: db.store, source: chain, startBlock: 0, confirmations: 1, reorgWindow: 8, nowSec: () => chain.now, token: usdc, maxRange: 2, overlap: 0 });
    chain.mine(10);
    const head = Number(await chain.getBlockNumber());

    expect(await small().catchUp(2)).toBe(2);
    expect(db.store.getCursor(chain.chainId)).toBe(4);

    let ticks = 0;
    expect(await small().catchUp(100, () => ++ticks > 1)).toBe(1);
    expect(db.store.getCursor(chain.chainId)).toBe(6);

    await small().catchUp(100);
    expect(db.store.getCursor(chain.chainId)).toBe(head + 1);
    expect(await small().catchUp(100)).toBe(1); // already at the head: one tick, then done
  });

  it("re-reads the whole overlap behind the cursor even when one range is smaller than it", async () => {
    const tiny = new Indexer({ store: db.store, source: chain, startBlock: 0, confirmations: 1, reorgWindow: 64, nowSec: () => chain.now, token: usdc, maxRange: 1 });
    await spend(4n, "tiny-range-1");
    const head = Number(await chain.getBlockNumber());
    // As if the head had been scanned while still empty and a one-block reorg then put this payment in it:
    // checkReorgs only re-checks blocks with stored events, so only the overlap re-read can find it.
    db.store.setCursor(chain.chainId, head + 1, chain.now);
    const spans: bigint[] = [];
    const getLogs = chain.getLogs.bind(chain);
    chain.getLogs = async (from, to) => {
      spans.push(to - from + 1n);
      return getLogs(from, to);
    };

    await tiny.catchUp(10);
    expect(spentEvents()).toHaveLength(1);
    expect(spans.every((s) => s <= 1n)).toBe(true);
    expect(db.store.getCursor(chain.chainId)).toBe(head + 1);
  });

  it("caps each getLogs range and waits when the start block is ahead of the node", async () => {
    const small = new Indexer({ store: db.store, source: chain, startBlock: 0, confirmations: 1, reorgWindow: 8, nowSec: () => chain.now, token: usdc, maxRange: 1, overlap: 0 });
    chain.mine(3);
    const r = await small.tick();
    expect(r.toBlock - r.fromBlock).toBe(0);

    const extra = tempStore();
    try {
      const late = new Indexer({ store: extra.store, source: chain, startBlock: 10_000, confirmations: 1, reorgWindow: 8, nowSec: () => chain.now, token: usdc });
      expect(await late.tick()).toMatchObject({ inserted: 0 });
    } finally {
      extra.cleanup();
    }
  });
});
