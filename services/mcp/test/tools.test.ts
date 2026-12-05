import { BankApiError, type PlanView, type ReceiptView, type RequestView } from "@agent-bank/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { budgetLookup, receiptLookup, registerTools, spendRequest, type BankReader, type ToolDeps } from "../src/tools.js";

const agent = privateKeyToAccount("0x3333333333333333333333333333333333333333333333333333333333333333");
const addr = "0x000000000000000000000000000000000000d0e5";

const plan: PlanView = {
  planId: "1",
  chainId: 84532,
  plansContract: addr,
  owner: addr,
  agent: { signer: agent.address, handle: "scout-b", displayName: "Scout B" },
  version: 2,
  revoked: false,
  payee: addr,
  stock: { token: addr, symbol: "TSLAc", feed: addr, sourceChainId: 8453 },
  token: { address: addr, symbol: "USDC", decimals: 6 },
  weeklyCap: "20000000",
  anchor: 1_796_914_800,
  expiry: 1_799_334_000,
  period: "0",
  periodStart: 1_796_914_800,
  periodEnd: 1_797_519_600,
  spentThisPeriod: "12000000",
  remaining: "8000000",
  walletBalance: "88000000",
  sourceBlock: "10",
  readAt: 1_796_914_900,
  pendingActions: [],
};

const baseRequest: RequestView = {
  id: "req_1",
  planId: "1",
  idempotencyKey: "demo-b-10",
  requestId: `0x${"11".repeat(32)}`,
  amount: "10000000",
  purpose: null,
  agent: plan.agent,
  version: 2,
  period: "0",
  status: "refused",
  blockedBy: "policy",
  reason: "cap_exceeded",
  message: "10.00 requested · 8.00 available",
  requested: "10000000",
  available: "8000000",
  observation: null,
  execution: null,
  paperFill: null,
  createdAt: 1,
  updatedAt: 1,
};

const confirmed: RequestView = {
  ...baseRequest,
  id: "req_2",
  amount: "8000000",
  status: "confirmed",
  blockedBy: null,
  reason: null,
  message: null,
  execution: { txHash: `0x${"ab".repeat(32)}`, status: "confirmed", blockNumber: "12", explorerUrl: "https://sepolia.basescan.org/tx/0xab", revertReason: null },
  paperFill: { simulated: true, label: "Simulated stock purchase", symbol: "TSLAc", quantity: "19710065", decimals: 9, display: "0.019710", priceDisplay: "405.88", spend: "8000000" },
};

const receipt: ReceiptView = {
  chainId: 84532,
  txHash: `0x${"ab".repeat(32)}`,
  logIndex: 0,
  blockNumber: "12",
  blockHash: `0x${"cd".repeat(32)}`,
  planId: "1",
  requestId: `0x${"11".repeat(32)}`,
  agent: plan.agent,
  version: 2,
  period: "0",
  amount: "8000000",
  recipient: addr,
  stock: addr,
  roundId: "7001",
  price: "40588400000",
  confirmed: true,
  superseded: false,
  explorerUrl: "https://sepolia.basescan.org/tx/0xab",
  requestRef: "req_2",
  paperFill: confirmed.paperFill,
};

function stub(overrides: Partial<BankReader> = {}): BankReader & { spends: unknown[] } {
  const spends: unknown[] = [];
  return {
    spends,
    getPlan: async () => plan,
    requestSpend: async (input) => {
      spends.push(input);
      return input.amount === 10_000_000n ? baseRequest : confirmed;
    },
    getRequest: async (id) => (id === "req_2" ? confirmed : baseRequest),
    listPlanReceipts: async () => [receipt],
    ...overrides,
  };
}

const deps = (client: BankReader, extra: Partial<ToolDeps> = {}): ToolDeps => ({ client, agent, defaultPlanId: 1n, newIdempotencyKey: () => "generated-key-1", ...extra });

describe("MCP tools", () => {
  it("budget_lookup states what is left, who the agent is and that nothing carries over", async () => {
    const r = await budgetLookup(deps(stub()), {});
    expect(r.content[0]?.text).toContain("8.00 of 20.00 left this week");
    expect(r.content[0]?.text).toContain("scout-b");
    expect(r.content[0]?.text).toContain("does not carry over");
    const revoked = await budgetLookup(deps(stub({ getPlan: async () => ({ ...plan, revoked: true }) })), { planId: "1" });
    expect(revoked.content[0]?.text).toContain("revoked");
  });

  it("spend_request explains a refusal and a settlement in plain words, with a reusable key", async () => {
    const client = stub();
    const refused = await spendRequest(deps(client), { amountUsdc: "10" });
    expect(refused.content[0]?.text).toBe("Refused (cap_exceeded): 10.00 requested · 8.00 available. Nothing was debited. Request req_1.");
    expect(refused.structuredContent).toMatchObject({ idempotencyKey: "generated-key-1" });

    const settled = await spendRequest(deps(client), { amountUsdc: "8.00", idempotencyKey: "retry-safe-8", purpose: "weekly" });
    expect(settled.content[0]?.text).toContain("Settled 8.00 test USDC on Base Sepolia");
    expect(settled.content[0]?.text).toContain("Simulated stock purchase: 0.019710 TSLAc at $405.88 (paper only, not held)");
    expect(client.spends[1]).toMatchObject({ planId: 1n, amount: 8_000_000n, idempotencyKey: "retry-safe-8", purpose: "weekly" });
  });

  it("describes skipped, reverted and pending outcomes", async () => {
    const outcomes: RequestView[] = [
      { ...baseRequest, status: "skipped", message: "Skipped: the reference price is older than the freshness limit. Nothing was debited." },
      { ...baseRequest, status: "reverted" },
      { ...baseRequest, status: "pending_reconciliation" },
    ];
    const texts = await Promise.all(outcomes.map(async (o) => (await receiptLookup(deps(stub({ getRequest: async () => o })), { requestId: "req_x" })).content[0]?.text));
    expect(texts[0]).toContain("older than the freshness limit");
    expect(texts[1]).toContain("reverted on chain");
    expect(texts[2]).toContain("pending reconciliation");
  });

  it("receipt_lookup lists settled spends and handles an empty plan", async () => {
    const r = await receiptLookup(deps(stub()), {});
    expect(r.content[0]?.text).toBe("8.00 test USDC · scout-b · v2 · confirmed · https://sepolia.basescan.org/tx/0xab");
    const empty = await receiptLookup(deps(stub({ listPlanReceipts: async () => [] })), { planId: "2" });
    expect(empty.content[0]?.text).toBe("No settled spends on this plan yet.");
  });

  it("reports bank refusals, bad input and outages as tool errors without throwing", async () => {
    const refused = await budgetLookup(deps(stub({ getPlan: async () => Promise.reject(new BankApiError(404, "plan_not_found", "No plan")) })), {});
    expect(refused).toMatchObject({ isError: true, content: [{ text: "Agent Bank refused the call (plan_not_found): No plan" }] });
    const noPlan = await budgetLookup({ client: stub(), agent }, {});
    expect(noPlan.content[0]?.text).toContain("planId is required");
    const zero = await spendRequest(deps(stub()), { amountUsdc: "0" });
    expect(zero.content[0]?.text).toContain("more than zero");
    const down = await receiptLookup(deps(stub({ getRequest: async () => Promise.reject(new TypeError("fetch failed")) })), { requestId: "req_1" });
    expect(down.content[0]?.text).toContain("unreachable");
  });

  it("never claims nothing was debited when a spend's outcome is unknown, and hands back the key to retry with", async () => {
    const dropped = await spendRequest(deps(stub({ requestSpend: async () => Promise.reject(new TypeError("fetch failed")) })), { amountUsdc: "8" });
    const serverError = await spendRequest(deps(stub({ requestSpend: async () => Promise.reject(new BankApiError(502, "bad_gateway", "Upstream")) })), { amountUsdc: "8" });
    for (const r of [dropped, serverError]) {
      expect(r.isError).toBe(true);
      expect(r.content[0]?.text).toContain("Outcome unknown");
      expect(r.content[0]?.text).toContain('idempotencyKey "generated-key-1"');
      expect(r.content[0]?.text).not.toContain("nothing was debited");
      expect(r.structuredContent).toMatchObject({ idempotencyKey: "generated-key-1", outcome: "unknown" });
    }

    const refused = await spendRequest(deps(stub({ requestSpend: async () => Promise.reject(new BankApiError(409, "idempotency_conflict", "Key reused")) })), { amountUsdc: "8", idempotencyKey: "retry-safe-8" });
    expect(refused.content[0]?.text).toBe("Agent Bank refused the call (idempotency_conflict): Key reused. Nothing was debited.");
    expect(refused.structuredContent).toMatchObject({ idempotencyKey: "retry-safe-8", outcome: "refused" });
  });

  it("serves the three tools over the MCP protocol", async () => {
    const server = new McpServer({ name: "agent-bank", version: "0.1.0" });
    registerTools(server, deps(stub()));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual(["budget_lookup", "receipt_lookup", "spend_request"]);
    const result = await client.callTool({ name: "spend_request", arguments: { amountUsdc: "10" } });
    expect((result.content as { text: string }[])[0]?.text).toContain("cap_exceeded");
    const invalid = await client.callTool({ name: "spend_request", arguments: { amountUsdc: "ten" } });
    expect(invalid.isError).toBe(true);
    await client.close();
    await server.close();
  });
});
