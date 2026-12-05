import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { BankApiError, BankClient } from "../src/client.js";
import { recoverSpendRequestSigner, requestIdFor, spendRequestFromWire } from "../src/protocol.js";
import type { PlanView, RequestView } from "../src/types.js";

const agent = privateKeyToAccount("0x00000000000000000000000000000000000000000000000000000000000000a1");

const plan: PlanView = {
  planId: "1",
  chainId: 84532,
  plansContract: "0x00000000000000000000000000000000a9e7b44c",
  owner: "0x00000000000000000000000000000000000000aa",
  agent: { signer: agent.address, handle: "agent-a", displayName: "Agent A" },
  version: 2,
  revoked: false,
  payee: "0x00000000000000000000000000000000000000fe",
  stock: { token: "0xb2000000000000000000001e800a7f5189430cd0", symbol: "TSLAc", feed: "0xfaf869185383a24f8cb00e27bda6b63b9905dcb4", sourceChainId: 8453 },
  token: { address: "0x036cbd53842c5426634e7929541ec2318f3dcf7e", symbol: "USDC", decimals: 6 },
  weeklyCap: "20000000",
  anchor: 1_796_000_000,
  expiry: 1_830_000_000,
  period: "0",
  periodStart: 1_796_000_000,
  periodEnd: 1_796_604_800,
  spentThisPeriod: "12000000",
  remaining: "8000000",
  walletBalance: "88000000",
  sourceBlock: "100",
  readAt: 1_796_000_100,
  pendingActions: [],
};

function requestView(body: { request: { requestId: string; amount: string } }): RequestView {
  return {
    id: "req_1",
    planId: "1",
    idempotencyKey: "demo-b-0008",
    requestId: body.request.requestId,
    amount: body.request.amount,
    purpose: null,
    agent: plan.agent,
    version: 2,
    period: "0",
    status: "confirmed",
    blockedBy: null,
    reason: null,
    message: null,
    requested: null,
    available: null,
    observation: null,
    execution: null,
    paperFill: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

interface Recorded {
  url: string;
  method: string;
  body?: string;
  headers: Record<string, string>;
}

function fakeFetch(responder: (call: Recorded, n: number) => Response | Promise<Response>) {
  const calls: Recorded[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Recorded = {
      url: String(url),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    };
    calls.push(call);
    return responder(call, calls.length);
  }) as typeof fetch;
  return { fn, calls };
}

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

describe("BankClient", () => {
  it("signs the request for the plan's current version, period, stock and payee", async () => {
    const { fn, calls } = fakeFetch((call) =>
      call.method === "GET" ? json(200, plan) : json(201, requestView(JSON.parse(call.body!))),
    );
    const client = new BankClient({ baseUrl: "http://bank.test/", apiKey: "ak_test", fetch: fn, nowSec: () => 1_796_000_200 });
    const view = await client.requestSpend({ agent, planId: 1n, amount: 8_000_000n, idempotencyKey: "demo-b-0008" });

    expect(view.status).toBe("confirmed");
    const post = calls[1]!;
    expect(post.url).toBe("http://bank.test/v1/requests");
    expect(post.headers["Idempotency-Key"]).toBe("demo-b-0008");
    expect(post.headers.authorization).toBe("Bearer ak_test");
    const body = JSON.parse(post.body!);
    const req = spendRequestFromWire(body.request);
    expect(req.version).toBe(2);
    expect(req.requestId).toBe(requestIdFor(1n, "demo-b-0008"));
    expect(req.expiry).toBe(1_796_000_200 + 600);
    expect(await recoverSpendRequestSigner({ chainId: 84532, plansContract: plan.plansContract as `0x${string}` }, req, body.signature)).toBe(agent.address);
  });

  it("retries a timed-out submission with the identical body", async () => {
    const { fn, calls } = fakeFetch((call, n) => {
      if (call.method === "GET") return json(200, plan);
      if (n === 2) throw new DOMException("timed out", "TimeoutError");
      return json(200, requestView(JSON.parse(call.body!)));
    });
    const client = new BankClient({ baseUrl: "http://bank.test", apiKey: "ak", fetch: fn, nowSec: () => 1_796_000_200 });
    await client.requestSpend({ agent, planId: 1n, amount: 8_000_000n, idempotencyKey: "demo-b-0008" });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0]!.body).toBe(posts[1]!.body);
  });

  it("surfaces an idempotency conflict as a typed error", async () => {
    const { fn } = fakeFetch((call) =>
      call.method === "GET" ? json(200, plan) : json(409, { error: { code: "idempotency_conflict", message: "different input" } }),
    );
    const client = new BankClient({ baseUrl: "http://bank.test", apiKey: "ak", fetch: fn });
    const err = await client.requestSpend({ agent, planId: 1n, amount: 1n, idempotencyKey: "demo-b-0008" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BankApiError);
    expect((err as BankApiError).status).toBe(409);
    expect((err as BankApiError).code).toBe("idempotency_conflict");
  });

  it("rejects a response that does not match the contract", async () => {
    const { fn } = fakeFetch(() => json(200, { planId: 1 }));
    const client = new BankClient({ baseUrl: "http://bank.test", fetch: fn });
    await expect(client.getPlan(1n)).rejects.toMatchObject({ code: "bad_response" });
  });

  it("retries 503 then gives up with the last error", async () => {
    const { fn, calls } = fakeFetch(() => json(503, { error: { code: "unavailable", message: "down" } }));
    const client = new BankClient({ baseUrl: "http://bank.test", fetch: fn, retries: 1 });
    await expect(client.getRequest("req_1")).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(2);
  });

  it("reads public, receipt, statement and handover endpoints", async () => {
    const { fn, calls } = fakeFetch((call) => {
      if (call.url.endsWith("/receipts")) return json(200, { receipts: [] });
      if (call.url.includes("/public/agents/")) {
        return json(200, { handle: "agent-a", displayName: "Agent A", photoUrl: null, trustLevel: "New", loanHistory: "No loan history", createdAt: 1 });
      }
      if (call.url.endsWith("/statement")) return json(200, { owner: plan.owner, plans: [], requests: [], receipts: [], mandateEvents: [] });
      return json(201, {
        action: { id: "act_1", kind: "handover", status: "prepared", newSigner: plan.payee, txHash: null, createdAt: 1 },
        call: { chainId: 84532, from: plan.owner, to: plan.owner, data: "0x", value: "0", description: "Replace agent" },
        expiresAt: 2,
      });
    });
    const client = new BankClient({ baseUrl: "http://bank.test", apiKey: "ak", fetch: fn });
    expect(await client.listPlanReceipts(1n)).toEqual([]);
    expect((await client.getPublicAgent("agent a")).trustLevel).toBe("New");
    expect((await client.getStatement()).owner).toBe(plan.owner);
    expect((await client.prepareHandover(1n, "agent-b")).action.kind).toBe("handover");
    expect(calls[1]!.url).toBe("http://bank.test/v1/public/agents/agent%20a");
  });
});
