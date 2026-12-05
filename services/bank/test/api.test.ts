import { BankApiError, BankClient, verifyWebhook } from "@agent-bank/sdk";
import { decodeFunctionData, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateWebhookUrl } from "../src/api.js";
import { buildBank, type Bank } from "../src/bank.js";
import { PLANS_ABI, SMART_WALLET_ABI } from "../src/chain/abi.js";
import { FakeChain, FakeMarket, UNIT, WALLET, keys, tempStore, testConfig, type TempStore } from "./fakes.js";

const BASE = "http://bank.test";

describe("account API", () => {
  let db: TempStore;
  let chain: FakeChain;
  let bank: Bank;
  let delivered: { url: string; body: string; header: string }[];

  const fetchApp = ((input: RequestInfo | URL, init?: RequestInit) => bank.app.request(input instanceof Request ? input : String(input), init)) as typeof fetch;
  const http = (path: string, init: RequestInit & { token?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.token) headers.set("authorization", `Bearer ${init.token}`);
    if (init.body) headers.set("content-type", "application/json");
    return bank.app.request(`${BASE}${path}`, { ...init, headers });
  };
  const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;

  beforeEach(() => {
    db = tempStore();
    chain = new FakeChain();
    chain.walletOwners.set(WALLET.toLowerCase(), new Set([keys.ownerEoa.address.toLowerCase()]));
    chain.balances.set(WALLET.toLowerCase(), 100n * UNIT);
    delivered = [];
    const webhookFetch = (async (url: string, init: RequestInit) => {
      delivered.push({ url, body: String(init.body), header: new Headers(init.headers).get("agentbank-signature") ?? "" });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    bank = buildBank(testConfig(db.path), { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, fetchFn: webhookFetch, allowInsecureWebhooks: true, log: () => undefined });
  });
  afterEach(async () => {
    await bank.stop();
    db.cleanup();
  });

  async function signIn(): Promise<string> {
    const challenge = await json<{ nonce: string; message: string }>(await http("/v1/auth/challenge", { method: "POST", body: JSON.stringify({ account: WALLET, eoa: keys.ownerEoa.address }) }));
    expect(challenge.message).toContain(WALLET);
    const signature = await keys.ownerEoa.signMessage({ message: challenge.message });
    const res = await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: challenge.nonce, signature }) });
    expect(res.status).toBe(200);
    return (await json<{ token: string }>(res)).token;
  }

  async function registerAgent(session: string, handle: string, signer: string): Promise<string> {
    const res = await http("/v1/agents", { method: "POST", token: session, body: JSON.stringify({ handle, displayName: `Agent ${handle}`, signer }) });
    expect(res.status).toBe(201);
    return (await json<{ apiKey: string }>(res)).apiKey;
  }

  it("signs the owner in with their wallet key and refuses a replayed or foreign challenge", async () => {
    const challenge = await json<{ nonce: string; message: string }>(await http("/v1/auth/challenge", { method: "POST", body: JSON.stringify({ account: WALLET, eoa: keys.ownerEoa.address }) }));
    const signature = await keys.ownerEoa.signMessage({ message: challenge.message });
    const ok = await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: challenge.nonce, signature }) });
    const { token } = await json<{ token: string }>(ok);
    const replay = await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: challenge.nonce, signature }) });
    expect(replay.status).toBe(401);

    const me = await json(await http("/v1/me", { token }));
    expect(me).toMatchObject({ kind: "owner", owner: WALLET, eoa: keys.ownerEoa.address });

    const foreign = await json<{ nonce: string; message: string }>(await http("/v1/auth/challenge", { method: "POST", body: JSON.stringify({ account: WALLET, eoa: keys.stranger.address }) }));
    const strangerSig = await keys.stranger.signMessage({ message: foreign.message });
    const denied = await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: foreign.nonce, signature: strangerSig }) });
    expect(denied.status).toBe(403);

    const wrongKey = await json<{ nonce: string; message: string }>(await http("/v1/auth/challenge", { method: "POST", body: JSON.stringify({ account: WALLET, eoa: keys.ownerEoa.address }) }));
    const badSig = await keys.stranger.signMessage({ message: wrongKey.message });
    expect((await http("/v1/auth/verify", { method: "POST", body: JSON.stringify({ nonce: wrongKey.nonce, signature: badSig }) })).status).toBe(401);
  });

  it("runs the judge walkthrough over HTTP with the SDK", async () => {
    const session = await signIn();
    const keyA = await registerAgent(session, "scout-a", keys.agentA.address);
    const keyB = await registerAgent(session, "scout-b", keys.agentB.address);
    expect((await http("/v1/agents", { method: "POST", token: session, body: JSON.stringify({ handle: "scout-a", displayName: "dup", signer: keys.agentA.address }) })).status).toBe(409);

    // Owner prepares the plan; the calldata is an executeBatch that adds the manager, approves and creates the plan.
    const prepared = await json<{ call: { to: string; from: string; data: Hex } }>(
      await http("/v1/plans/prepare", { method: "POST", token: session, body: JSON.stringify({ agentHandle: "scout-a", weeklyCap: (20n * UNIT).toString() }) }),
    );
    expect(prepared.call).toMatchObject({ to: WALLET, from: keys.ownerEoa.address });
    const batch = decodeFunctionData({ abi: SMART_WALLET_ABI, data: prepared.call.data });
    expect(batch.functionName).toBe("executeBatch");
    const calls = batch.args[0] as readonly { target: string; data: Hex }[];
    expect(calls).toHaveLength(3);
    expect(decodeFunctionData({ abi: PLANS_ABI, data: calls[2]!.data }).functionName).toBe("createPlan");

    // The owner's wallet sends it; the fake chain stands in for that transaction.
    const planId = chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    chain.mine(2);
    await bank.runOnce();

    const agentA = new BankClient({ baseUrl: BASE, apiKey: keyA, fetch: fetchApp, nowSec: () => chain.now });
    const plan = await agentA.getPlan(planId);
    expect(plan).toMatchObject({ weeklyCap: "20000000", remaining: "20000000", agent: { handle: "scout-a" }, version: 1 });

    const a12 = await agentA.requestSpend({ agent: keys.agentA, planId, amount: 12n * UNIT, idempotencyKey: "demo-a-12", purpose: "Weekly TSLAc allowance" });
    expect(a12).toMatchObject({ status: "confirmed", amount: "12000000", purpose: "Weekly TSLAc allowance" });
    expect(a12.execution?.explorerUrl).toContain("https://sepolia.basescan.org/tx/0x");
    const replay = await agentA.requestSpend({ agent: keys.agentA, planId, amount: 12n * UNIT, idempotencyKey: "demo-a-12", purpose: "Weekly TSLAc allowance" });
    expect(replay.id).toBe(a12.id);

    // Handover: prepared calldata, then the chain change, then the indexer confirms the action.
    const owner = new BankClient({ baseUrl: BASE, apiKey: session, fetch: fetchApp });
    const handover = await owner.prepareHandover(planId, "scout-b");
    expect(handover.action).toMatchObject({ kind: "handover", status: "prepared", newSigner: keys.agentB.address });
    const inner = decodeFunctionData({ abi: SMART_WALLET_ABI, data: handover.call.data as Hex }).args[0] as readonly { data: Hex }[];
    expect(decodeFunctionData({ abi: PLANS_ABI, data: inner[0]!.data })).toMatchObject({ functionName: "replaceAgent", args: [planId, keys.agentB.address, 1] });
    const submitted = await http(`/v1/actions/${handover.action.id}/submitted`, { method: "POST", token: session, body: JSON.stringify({ txHash: `0x${"ab".repeat(32)}` }) });
    expect((await json(submitted)).status).toBe("submitted");
    chain.replaceAgent(planId, keys.agentB.address);
    chain.mine(2);
    await bank.runOnce();
    expect((await owner.getPlan(planId)).pendingActions).toEqual([]);

    const agentB = new BankClient({ baseUrl: BASE, apiKey: keyB, fetch: fetchApp, nowSec: () => chain.now });
    const b10 = await agentB.requestSpend({ agent: keys.agentB, planId, amount: 10n * UNIT, idempotencyKey: "demo-b-10" });
    expect(b10).toMatchObject({ status: "refused", reason: "cap_exceeded", message: "10.00 requested · 8.00 available" });
    const skipped = await agentB.requestSpend({ agent: keys.agentB, planId, amount: 1n, idempotencyKey: "demo-b-stale", marketData: "fixture:stale" });
    expect(skipped).toMatchObject({ status: "skipped", blockedBy: "market_data" });
    const b8 = await agentB.requestSpend({ agent: keys.agentB, planId, amount: 8n * UNIT, idempotencyKey: "demo-b-8" });
    expect(b8.status).toBe("confirmed");

    // Agent A's key can still read but can no longer spend, and cannot see B's requests.
    const late = await agentA.requestSpend({ agent: keys.agentA, planId, amount: 1n, idempotencyKey: "demo-a-late" });
    expect(late.reason).toBe("not_current_agent");
    await expect(agentA.getRequest(b8.id)).rejects.toMatchObject({ status: 404 });

    chain.mine(2);
    await bank.runOnce();
    const receipts = await owner.listPlanReceipts(planId);
    expect(receipts.map((r) => r.amount)).toEqual(["8000000", "12000000"]);
    expect(receipts.every((r) => r.paperFill?.simulated === true)).toBe(true);

    const statement = await owner.getStatement();
    expect(statement.plans[0]).toMatchObject({ remaining: "0", spentThisPeriod: "20000000", version: 2 });
    expect(statement.mandateEvents.map((m) => m.kind)).toEqual(["replaced", "created"]);
    expect(statement.requests.map((r) => r.status).sort()).toEqual(["confirmed", "confirmed", "refused", "refused", "skipped"]);
    expect((await agentA.getRequest(a12.id)).paperFill?.label).toBe("Simulated stock purchase");

    expect(await owner.getPublicAgent("scout-b")).toMatchObject({ displayName: "Agent scout-b", trustLevel: "New", loanHistory: "No loan history" });

    const revoke = await json<{ action: { kind: string } }>(await http(`/v1/plans/${planId}/revoke`, { method: "POST", token: session, body: "{}" }));
    expect(revoke.action.kind).toBe("revoke");
  });

  it("delivers signed webhooks and rotates secrets", async () => {
    const session = await signIn();
    expect((await http("/v1/webhooks", { method: "POST", token: session, body: JSON.stringify({ url: "ftp://x" }) })).status).toBe(400);
    const created = await json<{ id: string; kid: string; secret: string }>(await http("/v1/webhooks", { method: "POST", token: session, body: JSON.stringify({ url: "http://localhost:9999/hook" }) }));
    expect(created.secret).toMatch(/^whsec_/);
    const listed = await json<{ endpoints: Record<string, unknown>[] }>(await http("/v1/webhooks", { token: session }));
    expect(listed.endpoints[0]).not.toHaveProperty("secret");

    chain.createPlan({ signer: keys.agentA.address, cap: 20n * UNIT });
    chain.mine(2);
    await bank.runOnce();
    expect(delivered).toHaveLength(1);
    const event = verifyWebhook({ body: delivered[0]!.body, header: delivered[0]!.header, secrets: { [created.kid]: created.secret }, nowSec: chain.now });
    expect(event).toMatchObject({ type: "mandate.changed", owner: WALLET, sequence: 1 });
    expect((await json<{ events: unknown[] }>(await http("/v1/events", { token: session }))).events).toHaveLength(1);

    const rotated = await json<{ kid: string; previousKid: string }>(await http(`/v1/webhooks/${created.id}/rotate`, { method: "POST", token: session }));
    expect(rotated.previousKid).toBe(created.kid);
    expect((await http("/v1/webhooks/whe_nope/rotate", { method: "POST", token: session })).status).toBe(404);
  });

  it("answers errors as JSON with the right status", async () => {
    const session = await signIn();
    const keyA = await registerAgent(session, "scout-a", keys.agentA.address);
    expect((await http("/v1/statement")).status).toBe(401);
    expect((await http("/v1/statement", { token: keyA })).status).toBe(403);
    expect((await http("/v1/requests", { method: "POST", token: session, body: "{}" })).status).toBe(403);
    expect((await http("/v1/plans/abc", { token: session })).status).toBe(400);
    expect((await http("/v1/plans/99", { token: session })).status).toBe(404);
    expect((await http("/v1/public/agents/nobody")).status).toBe(404);
    expect((await http("/v1/nope")).status).toBe(404);
    const badJson = await http("/v1/agents", { method: "POST", token: session, body: "{not json" });
    expect(await json(badJson)).toEqual({ error: { code: "invalid_json", message: "The body must be JSON." } });
    expect((await http("/v1/agents", { method: "POST", token: session, body: JSON.stringify({ handle: "A!", displayName: "x", signer: keys.agentA.address }) })).status).toBe(400);
    expect((await http("/v1/requests", { method: "POST", token: keyA, headers: { "idempotency-key": "other-key-1" }, body: JSON.stringify({}) })).status).toBe(400);
    expect((await http("/v1/actions/act_missing/cancel", { method: "POST", token: session })).status).toBe(404);
    expect(await json(await http("/health"))).toMatchObject({ ok: true, chainId: 84532 });

    const client = new BankClient({ baseUrl: BASE, apiKey: keyA, fetch: fetchApp, retries: 0 });
    await expect(client.getStatement()).rejects.toBeInstanceOf(BankApiError);
  });

  it("prepares wallet creation for a new owner key without sign-in", async () => {
    const res = await json<{ wallet: string; deployed: boolean; call: { to: string } }>(await http("/v1/wallets/prepare", { method: "POST", body: JSON.stringify({ from: keys.stranger.address }) }));
    expect(res.deployed).toBe(false);
    expect(res.call.to).toBe("0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a");
  });

  it("refuses private or plain-http webhook targets outside development", () => {
    expect(() => validateWebhookUrl("http://example.com/hook", false)).toThrow(/https/);
    expect(() => validateWebhookUrl("https://localhost/hook", false)).toThrow(/public/);
    expect(() => validateWebhookUrl("https://10.0.0.8/hook", false)).toThrow(/public/);
    expect(() => validateWebhookUrl("https://[::1]/hook", false)).toThrow(/public/);
    expect(() => validateWebhookUrl("not a url", false)).toThrow(/absolute/);
    expect(validateWebhookUrl("https://hooks.example.com/agent-bank", false)).toBe("https://hooks.example.com/agent-bank");
  });
});
