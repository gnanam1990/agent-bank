import { spendRequestToWire } from "@agent-bank/sdk";
import { getAddress, type LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBank, type Bank } from "../src/bank.js";
import { FakeChain, FakeMarket, UNIT, WALLET, keys, signedRequest, tempStore, testConfig, type TempStore } from "./fakes.js";

const BASE = "http://bank.test";
/** A second owner on the same bank, with its own agent key. */
const OTHER_WALLET = getAddress("0x000000000000000000000000000000000000beef");
const mallory = privateKeyToAccount("0x6666666666666666666666666666666666666666666666666666666666666666");

class OtherDeployment extends FakeChain {
  override readonly plansAddress = getAddress("0x00000000000000000000000000000000000b0b00");
}

type Json = Record<string, unknown>;

/** Every read and replay is scoped to the caller: an agent sees only its plans and requests, an owner only theirs. */
describe("access scoping", () => {
  let db: TempStore;
  let chain: FakeChain;
  let bank: Bank;

  const http = (path: string, init: RequestInit & { token?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.token) headers.set("authorization", `Bearer ${init.token}`);
    if (init.body) headers.set("content-type", "application/json");
    return bank.app.request(`${BASE}${path}`, { ...init, headers });
  };
  const json = async <T = Json>(res: Response) => (await res.json()) as T;

  beforeEach(() => {
    db = tempStore();
    chain = new FakeChain();
    chain.walletOwners.set(WALLET.toLowerCase(), new Set([keys.ownerEoa.address.toLowerCase()]));
    chain.walletOwners.set(OTHER_WALLET.toLowerCase(), new Set([keys.stranger.address.toLowerCase()]));
    chain.balances.set(WALLET.toLowerCase(), 100n * UNIT);
    bank = buildBank(testConfig(db.path), { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, allowInsecureWebhooks: true, log: () => undefined });
  });
  afterEach(async () => {
    await bank.stop();
    db.cleanup();
  });

  async function signIn(wallet: string, eoa: LocalAccount): Promise<string> {
    const challenge = await json<{ nonce: string; message: string }>(await http("/v1/auth/challenge", { method: "POST", body: JSON.stringify({ account: wallet, eoa: eoa.address }) }));
    const signature = await eoa.signMessage!({ message: challenge.message });
    return (await json<{ token: string }>(await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: challenge.nonce, signature }) }))).token;
  }

  async function agentKey(session: string, handle: string, signer: string): Promise<string> {
    const res = await http("/v1/agents", { method: "POST", token: session, body: JSON.stringify({ handle, displayName: handle, signer }) });
    expect(res.status).toBe(201);
    return (await json<{ apiKey: string }>(res)).apiKey;
  }

  async function spend(token: string, agent: LocalAccount, planId: bigint, amount: bigint, key: string): Promise<Response> {
    const { request, signature } = await signedRequest(chain, agent, planId, amount, key);
    return http("/v1/requests", { method: "POST", token, body: JSON.stringify({ request: spendRequestToWire(request), signature, idempotencyKey: key }) });
  }

  async function indexed(): Promise<void> {
    chain.mine(2);
    await bank.runOnce();
  }

  it("lets an agent read only the plans it is or was the agent of", async () => {
    const session = await signIn(WALLET, keys.ownerEoa);
    const keyA = await agentKey(session, "scout-a", keys.agentA.address);
    const keyB = await agentKey(session, "scout-b", keys.agentB.address);
    const planA = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    const planB = chain.createPlan({ signer: keys.agentB.address, cap: 20n * UNIT });
    await indexed();

    expect((await http(`/v1/plans/${planA}`, { token: keyA })).status).toBe(200);
    expect((await http(`/v1/plans/${planA}/receipts`, { token: keyA })).status).toBe(200);
    expect((await http(`/v1/plans/${planB}`, { token: keyA })).status).toBe(404);
    expect((await http(`/v1/plans/${planB}/receipts`, { token: keyA })).status).toBe(404);
    expect((await http(`/v1/plans/${planB}`, { token: session })).status).toBe(200);

    // After a handover the former agent can still read the plan it ran (to be told why it is refused), never others.
    chain.replaceAgent(planA, keys.agentB.address);
    await indexed();
    expect((await http(`/v1/plans/${planA}`, { token: keyA })).status).toBe(200);
    expect((await http(`/v1/plans/${planA}`, { token: keyB })).status).toBe(200);
    expect((await http(`/v1/plans/${planB}`, { token: keyA })).status).toBe(404);
    // A plan created later for another agent stays closed to agent A.
    const planC = chain.createPlan({ signer: keys.agentB.address, cap: 5n * UNIT });
    await indexed();
    expect((await http(`/v1/plans/${planC}/receipts`, { token: keyA })).status).toBe(404);
  });

  it("refuses to replay one agent's request to another agent that reuses its idempotency key", async () => {
    const session = await signIn(WALLET, keys.ownerEoa);
    const keyA = await agentKey(session, "scout-a", keys.agentA.address);
    const keyB = await agentKey(session, "scout-b", keys.agentB.address);
    const planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    await indexed();

    const first = await spend(keyA, keys.agentA, planId, UNIT, "shared-key-1");
    expect(first.status).toBe(201);
    const firstId = (await json<{ id: string }>(first)).id;

    const copy = await spend(keyB, keys.agentB, planId, UNIT, "shared-key-1");
    expect(copy.status).toBe(409);
    const body = await copy.text();
    expect(body).toContain("idempotency_conflict");
    expect(body).not.toContain(firstId);
  });

  it("never links another owner's settled spend to a request that reused its plan and key", async () => {
    const session = await signIn(WALLET, keys.ownerEoa);
    const keyA = await agentKey(session, "scout-a", keys.agentA.address);
    const otherSession = await signIn(OTHER_WALLET, keys.stranger);
    const keyMallory = await agentKey(otherSession, "mallory", mallory.address);
    const planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    await indexed();

    // Mallory files first against the victim's plan with the victim's (guessable) key, and is refused.
    const probe = await spend(keyMallory, mallory, planId, 2n * UNIT, "weekly-1");
    expect(await json(probe.clone())).toMatchObject({ status: "refused", reason: "plan_not_found" });
    const probeId = (await json<{ id: string }>(probe)).id;

    const real = await json<{ id: string; status: string }>(await spend(keyA, keys.agentA, planId, 2n * UNIT, "weekly-1"));
    expect(real.status).toBe("confirmed");
    await indexed();

    const seen = await json(await http(`/v1/requests/${probeId}`, { token: keyMallory }));
    expect(seen).toMatchObject({ status: "refused", paperFill: null, execution: null });

    expect(await json(await http(`/v1/requests/${real.id}`, { token: keyA }))).toMatchObject({ status: "confirmed", paperFill: { simulated: true } });
    const { receipts } = await json<{ receipts: { requestRef: string | null }[] }>(await http(`/v1/plans/${planId}/receipts`, { token: session }));
    expect(receipts.map((r) => r.requestRef)).toEqual([real.id]);
    const { events } = await json<{ events: { type: string; resource: { id: string } }[] }>(await http("/v1/events", { token: session }));
    expect(events.find((e) => e.type === "payment.settled")?.resource.id).toBe(real.id);
  });

  it("never reconciles another owner's request into a confirmed spend after a failed plan read", async () => {
    const session = await signIn(WALLET, keys.ownerEoa);
    const keyA = await agentKey(session, "scout-a", keys.agentA.address);
    const otherSession = await signIn(OTHER_WALLET, keys.stranger);
    const keyMallory = await agentKey(otherSession, "mallory", mallory.address);
    const planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    await indexed();

    // The plan read fails while Mallory's cross-owner request is decided, so it waits for reconciliation.
    const readPlan = chain.readPlan.bind(chain);
    chain.readPlan = async () => {
      throw new Error("rpc down");
    };
    const probe = await json<{ id: string; status: string }>(await spend(keyMallory, mallory, planId, 2n * UNIT, "weekly-2"));
    chain.readPlan = readPlan;
    expect(probe.status).toBe("pending_reconciliation");

    // The real owner's spend then uses the same on-chain request ID.
    expect((await json(await spend(keyA, keys.agentA, planId, 2n * UNIT, "weekly-2"))).status).toBe("confirmed");
    await indexed();

    expect(await json(await http(`/v1/requests/${probe.id}`, { token: keyMallory }))).toMatchObject({ status: "refused", reason: "plan_not_found", execution: null });
  });

  it("lists only plans the owner still owns on chain", async () => {
    const session = await signIn(WALLET, keys.ownerEoa);
    const planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    await indexed();
    expect((await json<{ plans: unknown[] }>(await http("/v1/plans", { token: session }))).plans).toHaveLength(1);

    // The stored PlanCreated says this owner, but the contract now answers with someone else's plan under that ID.
    const current = chain.plans.get(planId)!;
    chain.plans.set(planId, { ...current, owner: OTHER_WALLET });
    expect((await json<{ plans: unknown[] }>(await http("/v1/plans", { token: session }))).plans).toEqual([]);
    expect((await json<{ plans: unknown[] }>(await http("/v1/statement", { token: session }))).plans).toEqual([]);
  });

  it("refuses to start on a database indexed for a different plans contract", async () => {
    await bank.stop();
    const redeployed = new OtherDeployment();
    expect(() => buildBank(testConfig(db.path), { chain: redeployed, market: new FakeMarket(() => redeployed.now), store: db.store, log: () => undefined })).toThrow(/different deployment/);

    // The original deployment still opens the same database.
    bank = buildBank(testConfig(db.path), { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, log: () => undefined });
    expect((await http("/health")).status).toBe(200);
  });

  it("refuses an unbound database that already holds indexed events", async () => {
    chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    await indexed();
    await bank.stop();
    // A database from before the binding existed: events, but no recorded deployment.
    db.store.db.prepare("DELETE FROM meta WHERE key = 'deployment'").run();
    expect(() => buildBank(testConfig(db.path), { chain, market: new FakeMarket(() => chain.now), store: db.store, log: () => undefined })).toThrow(/no recorded deployment/);

    // An operator who has checked the database records its deployment by hand, and the bank starts again.
    db.store.db.prepare("INSERT INTO meta (key, value) VALUES ('deployment', ?)").run(`${chain.chainId}:${chain.plansAddress.toLowerCase()}`);
    bank = buildBank(testConfig(db.path), { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, log: () => undefined });
    expect((await http("/health")).status).toBe(200);
  });
});
