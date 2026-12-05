import { describe, expect, it, vi } from "vitest";
import { ApiError, createBankApi } from "../../src/lib/api";
import { EOA, jsonResponse, makePlan, makeReceipt, makeStatement, OWNER, SIGNER, TX } from "../fixtures";

type Call = { url: string; init: RequestInit | undefined };

function setup(responses: Array<Response | Error>, token: string | null = "abs_session") {
  const calls: Call[] = [];
  const queue = [...responses];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error("no response queued");
    if (next instanceof Error) throw next;
    return next;
  });
  const onUnauthorized = vi.fn();
  const api = createBankApi({ baseUrl: "http://bank.test/", fetch, getToken: () => token, onUnauthorized });
  return { api, calls, onUnauthorized };
}

const header = (call: Call | undefined, name: string): string | undefined => (call?.init?.headers as Record<string, string> | undefined)?.[name];
const body = (call: Call | undefined): unknown => (call?.init?.body ? JSON.parse(String(call.init.body)) : undefined);

const preparedCall = { chainId: 84532, from: EOA, to: OWNER, data: "0xabcdef", value: "0", description: "Do it" };
const pendingAction = { id: "act_1", kind: "revoke", status: "prepared", newSigner: null, txHash: null, createdAt: 1 };

describe("createBankApi: success parsing", () => {
  it("parses the statement and sends the bearer token", async () => {
    const statement = makeStatement();
    const { api, calls } = setup([jsonResponse(statement)]);
    await expect(api.statement()).resolves.toEqual(statement);
    expect(calls[0]?.url).toBe("http://bank.test/v1/statement");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(header(calls[0], "authorization")).toBe("Bearer abs_session");
  });

  it("sends JSON bodies and omits auth on public routes", async () => {
    const { api, calls } = setup([
      jsonResponse({ nonce: "ab".repeat(16), message: "Agent Bank owner sign-in", expiresAt: 10 }),
      jsonResponse({ token: "abs_x", owner: OWNER, expiresAt: 20 }),
      jsonResponse({ handle: "atlas", displayName: "Atlas", photoUrl: null, trustLevel: "New", loanHistory: "No loan history", createdAt: 5 }),
    ]);
    await api.authChallenge(OWNER, EOA);
    await api.authVerify("ab".repeat(16), "0xsig");
    const profile = await api.publicAgent("atlas");
    expect(profile.trustLevel).toBe("New");
    expect(body(calls[0])).toEqual({ account: OWNER, eoa: EOA });
    expect(header(calls[0], "content-type")).toBe("application/json");
    expect(header(calls[0], "authorization")).toBeUndefined();
    expect(body(calls[1])).toEqual({ nonce: "ab".repeat(16), signature: "0xsig" });
    expect(calls[2]?.url).toBe("http://bank.test/v1/public/agents/atlas");
  });

  it("unwraps list endpoints", async () => {
    const agent = { id: "agt_1", handle: "atlas", displayName: "Atlas", signer: SIGNER, photoUrl: null, createdAt: 1 };
    const endpoint = { id: "whe_1", url: "https://example.com/h", kid: "k_1", previousKid: null, createdAt: 1 };
    const event = { id: "evt_1", type: "plan.skipped", version: 1, createdAt: 1, owner: OWNER, sequence: 1, resource: { kind: "request", id: "req_1" }, data: {} };
    const { api } = setup([
      jsonResponse({ agents: [agent] }),
      jsonResponse({ plans: [makePlan()] }),
      jsonResponse({ receipts: [makeReceipt()] }),
      jsonResponse({ endpoints: [endpoint] }),
      jsonResponse({ events: [event] }),
    ]);
    expect(await api.listAgents()).toEqual([agent]);
    expect((await api.listPlans())[0]?.planId).toBe("1");
    expect((await api.planReceipts("1"))[0]?.txHash).toBe(TX);
    expect(await api.listWebhooks()).toEqual([endpoint]);
    expect((await api.listEvents())[0]?.type).toBe("plan.skipped");
  });

  it("calls every owner write route with the documented payloads", async () => {
    const prepared = { action: pendingAction, call: preparedCall, expiresAt: 99 };
    const { api, calls } = setup([
      jsonResponse({ wallet: OWNER, deployed: false, call: preparedCall }),
      jsonResponse({ agent: { id: "agt_1", handle: "atlas", displayName: "Atlas", signer: SIGNER, photoUrl: null, createdAt: 1 }, apiKey: "abk_agent_x", apiKeyId: "key_1" }, 201),
      jsonResponse({ call: preparedCall, permission: { allowance: "20000000", period: 604800 } }),
      jsonResponse(makePlan()),
      jsonResponse(prepared),
      jsonResponse(prepared),
      jsonResponse({ ...pendingAction, status: "submitted", txHash: TX }),
      jsonResponse({ ...pendingAction, status: "cancelled" }),
      jsonResponse({ id: "whe_1", url: "https://example.com/h", kid: "k_1", secret: "whsec_x", createdAt: 1 }, 201),
      jsonResponse({ id: "whe_1", kid: "k_2", secret: "whsec_y", previousKid: "k_1" }),
      jsonResponse({ kind: "owner", owner: OWNER, eoa: EOA }),
    ]);
    expect((await api.prepareWallet(EOA)).wallet).toBe(OWNER);
    expect((await api.registerAgent({ handle: "atlas", displayName: "Atlas", signer: SIGNER })).apiKey).toBe("abk_agent_x");
    await api.preparePlan({ agentHandle: "atlas", weeklyCap: "20000000", durationDays: 30 });
    await api.getPlan("1");
    await api.prepareHandover("1", "nova");
    await api.prepareRevoke("1");
    expect((await api.markSubmitted("act_1", TX)).status).toBe("submitted");
    expect((await api.cancelAction("act_1")).status).toBe("cancelled");
    expect((await api.createWebhook("https://example.com/h")).secret).toBe("whsec_x");
    expect((await api.rotateWebhook("whe_1")).previousKid).toBe("k_1");
    expect((await api.me()).kind).toBe("owner");

    expect(calls.map((c) => `${c.init?.method} ${c.url.replace("http://bank.test", "")}`)).toEqual([
      "POST /v1/wallets/prepare",
      "POST /v1/agents",
      "POST /v1/plans/prepare",
      "GET /v1/plans/1",
      "POST /v1/plans/1/handover",
      "POST /v1/plans/1/revoke",
      "POST /v1/actions/act_1/submitted",
      "POST /v1/actions/act_1/cancel",
      "POST /v1/webhooks",
      "POST /v1/webhooks/whe_1/rotate",
      "GET /v1/me",
    ]);
    expect(body(calls[0])).toEqual({ from: EOA });
    expect(header(calls[0], "authorization")).toBeUndefined();
    expect(body(calls[2])).toEqual({ agentHandle: "atlas", weeklyCap: "20000000", durationDays: 30 });
    expect(body(calls[4])).toEqual({ newAgentHandle: "nova" });
    expect(body(calls[5])).toEqual({});
    expect(body(calls[6])).toEqual({ txHash: TX });
    expect(calls[7]?.init?.body).toBeUndefined();
  });

  it("works without a token getter", async () => {
    const fetch = vi.fn(async () => jsonResponse(makeStatement()));
    const api = createBankApi({ baseUrl: "http://bank.test", fetch });
    await api.statement();
    const init = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect((init[1].headers as Record<string, string>).authorization).toBeUndefined();
  });
});

describe("createBankApi: error mapping", () => {
  it("maps the bank's error envelope to ApiError", async () => {
    const { api } = setup([jsonResponse({ error: { code: "handle_taken", message: "That handle is already registered." } }, 409)]);
    const err = await api.registerAgent({ handle: "atlas", displayName: "Atlas", signer: SIGNER }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "handle_taken", message: "That handle is already registered." });
  });

  it("signals 401 on authenticated calls only", async () => {
    const unauthorized = { error: { code: "unauthorized", message: "Sign in or send an API key." } };
    const { api, onUnauthorized } = setup([jsonResponse(unauthorized, 401), jsonResponse(unauthorized, 401)]);
    await expect(api.statement()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    await expect(api.authVerify("n", "s")).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("maps non-JSON and unexpected error bodies to http_error", async () => {
    const { api } = setup([new Response("Bad Gateway", { status: 502 }), new Response("", { status: 500 })]);
    await expect(api.statement()).rejects.toMatchObject({ status: 502, code: "http_error" });
    await expect(api.statement()).rejects.toMatchObject({ status: 500, code: "http_error" });
  });

  it("reports an unreachable bank as network_error", async () => {
    const { api } = setup([new TypeError("Failed to fetch")]);
    await expect(api.statement()).rejects.toMatchObject({ status: 0, code: "network_error" });
  });
});

describe("createBankApi: schema mismatch", () => {
  it("rejects responses that break the contract", async () => {
    const broken = { ...makeStatement(), plans: [{ ...makePlan(), remaining: "-5" }] };
    const { api } = setup([jsonResponse(broken), jsonResponse({ plans: "nope" }), new Response("not json", { status: 200 })]);
    const err = await api.statement().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "schema_mismatch" });
    expect((err as ApiError).message).toContain("plans.0.remaining");
    await expect(api.listPlans()).rejects.toMatchObject({ code: "schema_mismatch" });
    await expect(api.listPlans()).rejects.toMatchObject({ code: "schema_mismatch" });
  });

  it("refuses a public profile with an unexpected trust level", async () => {
    const { api } = setup([
      jsonResponse({ handle: "atlas", displayName: "Atlas", photoUrl: null, trustLevel: "Gold", loanHistory: "No loan history", createdAt: 5 }),
    ]);
    await expect(api.publicAgent("atlas")).rejects.toMatchObject({ code: "schema_mismatch" });
  });
});
