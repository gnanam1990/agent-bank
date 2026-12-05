import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RequestError, RequestService, type AgentCaller } from "../src/requests.js";
import { FakeChain, FakeMarket, UNIT, WALLET, keys, signedRequest, tempStore, type TempStore } from "./fakes.js";

const callerA: AgentCaller = { owner: WALLET, agentId: "agt_a", signer: keys.agentA.address };
const callerB: AgentCaller = { owner: WALLET, agentId: "agt_b", signer: keys.agentB.address };

describe("RequestService", () => {
  let db: TempStore;
  let chain: FakeChain;
  let market: FakeMarket;
  let service: RequestService;
  let planId: bigint;

  beforeEach(() => {
    db = tempStore();
    chain = new FakeChain();
    market = new FakeMarket(() => chain.now);
    service = new RequestService({ store: db.store, chain, market, receiptTimeoutMs: 1000, nowSec: () => chain.now, broadcastGraceSec: 60 });
    chain.balances.set(WALLET.toLowerCase(), 100n * UNIT);
    planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
  });
  afterEach(() => db.cleanup());

  const submit = async (caller: AgentCaller, agent = keys.agentA, amount = 12n, key = "spend-0001", opts: { marketData?: "live" | "fixture:stale"; purpose?: string | null } = {}) => {
    const { request, signature } = await signedRequest(chain, agent, planId, amount * UNIT, key);
    return service.submit(caller, { request, signature, idempotencyKey: key, purpose: opts.purpose ?? null, marketData: opts.marketData ?? "live" });
  };

  it("runs the core promise: A spends 12, owner hands over, B's 10 is refused, B's 8 settles", async () => {
    const a = await submit(callerA, keys.agentA, 12n, "a-spend-12");
    expect(a.row.status).toBe("confirmed");
    expect(a.row.tx_hash).toMatch(/^0x/);
    expect(JSON.parse(a.row.observation ?? "{}")).toMatchObject({ source: "live", signed: true, sessionOverride: true });

    chain.replaceAgent(planId, keys.agentB.address);

    const old = await signedRequest(chain, keys.agentA, planId, UNIT, "a-after-handover", { version: 1 });
    const stale = await service.submit(callerA, { ...old, idempotencyKey: "a-after-handover", purpose: null, marketData: "live" });
    expect(stale.row).toMatchObject({ status: "refused", blocked_by: "policy", reason: "stale_version" });

    const b10 = await submit(callerB, keys.agentB, 10n, "b-spend-10");
    expect(b10.row).toMatchObject({ status: "refused", reason: "cap_exceeded", requested: "10000000", available: "8000000" });
    expect(b10.row.message).toBe("10.00 requested · 8.00 available");

    const b8 = await submit(callerB, keys.agentB, 8n, "b-spend-8");
    expect(b8.row.status).toBe("confirmed");
    expect((await chain.readPlan(planId))?.remaining).toBe(0n);
    expect(chain.sent).toHaveLength(2);
  });

  it("returns the original request for a repeated key and refuses a changed body under the same key", async () => {
    const first = await submit(callerA, keys.agentA, 5n, "same-key-01");
    const again = await submit(callerA, keys.agentA, 5n, "same-key-01");
    expect(again.created).toBe(false);
    expect(again.row.id).toBe(first.row.id);
    expect(chain.sent).toHaveLength(1);
    await expect(submit(callerA, keys.agentA, 6n, "same-key-01")).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
  });

  it("serializes racing requests so only one can take the last of the allowance", async () => {
    const [x, y] = await Promise.all([submit(callerA, keys.agentA, 12n, "race-one-1"), submit(callerA, keys.agentA, 12n, "race-two-2")]);
    expect([x.row.status, y.row.status].sort()).toEqual(["confirmed", "refused"]);
    expect([x.row.reason, y.row.reason]).toContain("cap_exceeded");
  });

  it("rejects requests that are not signed by the calling agent, or whose IDs do not match the key", async () => {
    await expect(submit(callerB, keys.agentA, 1n, "wrong-caller")).rejects.toMatchObject({ status: 403, code: "signature_not_from_caller" });
    const { request, signature } = await signedRequest(chain, keys.agentA, planId, UNIT, "key-one-1");
    await expect(service.submit(callerA, { request, signature, idempotencyKey: "key-two-2", purpose: null, marketData: "live" })).rejects.toMatchObject({ code: "request_id_mismatch" });
    await expect(service.submit(callerA, { request, signature, idempotencyKey: "bad key!", purpose: null, marketData: "live" })).rejects.toBeInstanceOf(RequestError);
    await expect(service.submit(callerA, { request, signature: "0x1234", idempotencyKey: "key-one-1", purpose: null, marketData: "live" })).rejects.toMatchObject({ code: "bad_signature" });
    await expect(submit(callerA, keys.agentA, 1n, "long-purpose", { purpose: "x".repeat(201) })).rejects.toMatchObject({ code: "invalid_purpose" });
    const zero = await signedRequest(chain, keys.agentA, planId, 0n, "zero-amount");
    await expect(service.submit(callerA, { ...zero, idempotencyKey: "zero-amount", purpose: null, marketData: "live" })).rejects.toMatchObject({ code: "invalid_amount" });
  });

  it("skips on stale fixture data, records why, debits nothing and queues plan.skipped", async () => {
    const r = await submit(callerA, keys.agentA, 5n, "stale-fixture", { marketData: "fixture:stale" });
    expect(r.row).toMatchObject({ status: "skipped", blocked_by: "market_data" });
    expect(r.row.reason).toContain("stale");
    expect(r.row.message).toContain("older than the freshness limit");
    const obs = JSON.parse(r.row.observation ?? "{}") as { source: string; fixtureLabel: string; signed: boolean };
    expect(obs).toMatchObject({ source: "fixture", signed: false });
    expect(obs.fixtureLabel).toContain("synthetic");
    expect(chain.sent).toHaveLength(0);
    const events = db.store.listOutbox(WALLET).map((e) => JSON.parse(e.body) as { type: string; resource: { id: string } });
    expect(events).toEqual([expect.objectContaining({ type: "plan.skipped", resource: { kind: "request", id: r.row.id } })]);
  });

  it("skips when the market source is unavailable or no observation signer is configured", async () => {
    market.unavailable = true;
    const down = await submit(callerA, keys.agentA, 1n, "market-down");
    expect(down.row).toMatchObject({ status: "skipped", reason: "source_unavailable" });

    const unsigned = new RequestService({ store: db.store, chain, market: new FakeMarket(() => chain.now, null), receiptTimeoutMs: 1000, nowSec: () => chain.now });
    const { request, signature } = await signedRequest(chain, keys.agentA, planId, UNIT, "no-signer-1");
    const r = await unsigned.submit(callerA, { request, signature, idempotencyKey: "no-signer-1", purpose: null, marketData: "live" });
    expect(r.row).toMatchObject({ status: "skipped", reason: "no_signer" });
    expect(r.row.message).toContain("no observation signer");
  });

  it("refuses by policy before touching the market: wrong agent, expired, wrong period, funds, unknown plan, revoked", async () => {
    const strangerCaller: AgentCaller = { owner: WALLET, agentId: "agt_x", signer: keys.stranger.address };
    expect((await submit(strangerCaller, keys.stranger, 1n, "stranger-1")).row.reason).toBe("not_current_agent");

    const expired = await signedRequest(chain, keys.agentA, planId, UNIT, "expired-01", { expiry: chain.now - 1 });
    expect((await service.submit(callerA, { ...expired, idempotencyKey: "expired-01", purpose: null, marketData: "live" })).row.reason).toBe("request_expired");

    const wrongPeriod = await signedRequest(chain, keys.agentA, planId, UNIT, "period-01", { period: 3n });
    const wp = await service.submit(callerA, { ...wrongPeriod, idempotencyKey: "period-01", purpose: null, marketData: "live" });
    expect(wp.row.reason).toBe("wrong_period");
    expect(wp.row.message).toContain("does not carry over");

    chain.balances.set(WALLET.toLowerCase(), 2n * UNIT);
    expect((await submit(callerA, keys.agentA, 3n, "poor-wallet")).row).toMatchObject({ reason: "insufficient_funds", available: "2000000" });

    const other = { ...callerA, owner: keys.stranger.address };
    expect((await submit(other, keys.agentA, 1n, "not-mine-1")).row.reason).toBe("plan_not_found");

    chain.revoke(planId);
    expect((await submit(callerA, keys.agentA, 1n, "revoked-01")).row.reason).toBe("plan_revoked");
    expect(market.calls).toHaveLength(0);
  });

  it("refuses when simulation says the contract would revert", async () => {
    chain.simulateExecute = async () => ({ ok: false, error: "ObservationStale", detail: "{}" });
    const r = await submit(callerA, keys.agentA, 1n, "sim-revert");
    expect(r.row).toMatchObject({ status: "refused", blocked_by: "simulation", reason: "ObservationStale" });
  });

  it("parks a failed broadcast for reconciliation and later declares it not sent", async () => {
    chain.failNextSend = true;
    const r = await submit(callerA, keys.agentA, 2n, "broadcast-1");
    expect(r.row).toMatchObject({ status: "pending_reconciliation", reason: "broadcast_error" });
    await service.reconcile();
    expect(db.store.findRequestById(r.row.id)?.status).toBe("pending_reconciliation");
    chain.now += 61;
    await service.reconcile();
    expect(db.store.findRequestById(r.row.id)).toMatchObject({ status: "refused", reason: "broadcast_failed" });
  });

  it("recovers a confirmed outcome after a receipt timeout", async () => {
    chain.stallReceipts = true;
    const r = await submit(callerA, keys.agentA, 4n, "timeout-01");
    expect(r.row).toMatchObject({ status: "pending_reconciliation", reason: "receipt_timeout", tx_status: "submitted" });
    await service.reconcile();
    expect(db.store.findRequestById(r.row.id)).toMatchObject({ status: "confirmed", tx_status: "confirmed", reason: null, message: null, blocked_by: null });
  });

  it("keeps reconciling later requests when one receipt read fails, then reports the failure", async () => {
    chain.stallReceipts = true;
    const first = await submit(callerA, keys.agentA, 1n, "reconcile-a");
    const second = await submit(callerA, keys.agentA, 1n, "reconcile-b");
    const realReceipt = chain.getReceipt.bind(chain);
    chain.getReceipt = async (hash) => (hash === first.row.tx_hash ? Promise.reject(new Error("rpc hiccup")) : realReceipt(hash));
    await expect(service.reconcile()).rejects.toThrow(/1 of 2/);
    expect(db.store.findRequestById(second.row.id)?.status).toBe("confirmed");
  });

  it("serializes relayer broadcasts across plans so two sends never share a nonce", async () => {
    const otherPlan = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    let inFlight = 0;
    let overlapped = false;
    const realSend = chain.sendExecute.bind(chain);
    chain.sendExecute = async (args) => {
      inFlight++;
      overlapped ||= inFlight > 1;
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return realSend(args);
    };
    const signedOther = await signedRequest(chain, keys.agentA, otherPlan, UNIT, "other-plan-1");
    await Promise.all([
      submit(callerA, keys.agentA, 1n, "same-time-1"),
      service.submit(callerA, { ...signedOther, idempotencyKey: "other-plan-1", purpose: null, marketData: "live" }),
    ]);
    expect(overlapped).toBe(false);
  });

  it("reconciles a reverted receipt and a request already used on chain", async () => {
    const r = await submit(callerA, keys.agentA, 1n, "reverted-01");
    db.store.updateRequest(r.row.id, { status: "submitted" });
    chain.getReceipt = async () => ({ status: "reverted", blockNumber: 9n });
    await service.reconcile();
    expect(db.store.findRequestById(r.row.id)).toMatchObject({ status: "reverted", reason: "transaction_reverted" });

    chain.getReceipt = async () => undefined;
    db.store.updateRequest(r.row.id, { status: "pending_reconciliation" });
    await service.reconcile();
    expect(db.store.findRequestById(r.row.id)?.status).toBe("confirmed");
  });

  it("reports a contract revert that only shows up in the receipt", async () => {
    chain.simulateExecute = async () => ({ ok: true });
    chain.replaceAgent(planId, keys.agentB.address);
    const req = await signedRequest(chain, keys.agentB, planId, UNIT, "revert-in-tx");
    chain.replaceAgent(planId, keys.agentA.address); // the plan moves on between policy read and inclusion
    chain.readPlan = (async (id: bigint) => ({ ...(await FakeChain.prototype.readPlan.call(chain, id))!, plan: { ...chain.plans.get(id)!, signer: keys.agentB.address, version: 2 } })) as FakeChain["readPlan"];
    const r = await service.submit(callerB, { ...req, idempotencyKey: "revert-in-tx", purpose: null, marketData: "live" });
    expect(r.row).toMatchObject({ status: "reverted", blocked_by: "chain", tx_status: "reverted" });
  });

  it("marks an unexpected processing failure for reconciliation instead of dropping it", async () => {
    chain.readPlan = async () => {
      throw new Error("rpc down");
    };
    const r = await submit(callerA, keys.agentA, 1n, "rpc-down-1");
    expect(r.row).toMatchObject({ status: "pending_reconciliation", reason: "processing_error" });
    // Raw RPC errors can carry a keyed RPC URL; agents get a fixed message, never the error text.
    expect(r.row.message).toBe("The bank could not finish processing this request; it will be reconciled from the chain.");
  });
});
