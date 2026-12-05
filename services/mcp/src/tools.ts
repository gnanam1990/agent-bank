import { randomUUID } from "node:crypto";
import { BankApiError, type BankClient, type PlanView, type ReceiptView, type RequestView } from "@agent-bank/sdk";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatUnits, parseUnits, type LocalAccount } from "viem";
import { z } from "zod";

export type BankReader = Pick<BankClient, "getPlan" | "requestSpend" | "getRequest" | "listPlanReceipts">;

export interface ToolDeps {
  readonly client: BankReader;
  /** The agent's own signing key. It signs spend requests locally; it never leaves this process. */
  readonly agent: LocalAccount;
  readonly defaultPlanId?: bigint;
  readonly newIdempotencyKey?: () => string;
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

class ToolInputError extends Error {}

const USDC_DECIMALS = 6;
const planIdInput = z.string().regex(/^[1-9][0-9]{0,77}$/).optional().describe("Plan ID; defaults to the plan this server was configured with");

export const inputs = {
  budget_lookup: { planId: planIdInput },
  spend_request: {
    planId: planIdInput,
    amountUsdc: z.string().regex(/^[0-9]{1,12}(\.[0-9]{1,6})?$/).describe('Amount of test USDC to spend, e.g. "8" or "8.50"'),
    idempotencyKey: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{8,128}$/)
      .optional()
      .describe("Reuse the same key when retrying, so one intent can never be debited twice"),
    purpose: z.string().max(200).optional().describe("Short reason shown to the owner"),
  },
  receipt_lookup: {
    requestId: z.string().max(80).optional().describe("A request ID returned by spend_request"),
    planId: planIdInput,
  },
};

const usdc = (base: string | bigint): string => Number(formatUnits(BigInt(base), USDC_DECIMALS)).toFixed(2);

function resolvePlan(deps: ToolDeps, planId: string | undefined): bigint {
  if (planId) return BigInt(planId);
  if (deps.defaultPlanId !== undefined) return deps.defaultPlanId;
  throw new ToolInputError("planId is required: no default plan is configured");
}

function ok(text: string, structured: Record<string, unknown>): ToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

function failure(err: unknown): ToolResult {
  const text =
    err instanceof BankApiError
      ? `Agent Bank refused the call (${err.code}): ${err.message}`
      : err instanceof ToolInputError
        ? err.message
        : "Agent Bank is unreachable right now.";
  return { content: [{ type: "text", text }], isError: true };
}

/** Only a 4xx is a definite refusal. A timeout, dropped connection or 5xx may have settled, so the key goes back for a safe retry. */
function spendFailure(err: unknown, idempotencyKey: string): ToolResult {
  if (err instanceof BankApiError && err.status < 500) {
    const text = `Agent Bank refused the call (${err.code}): ${err.message}. Nothing was debited.`;
    return { content: [{ type: "text", text }], structuredContent: { idempotencyKey, outcome: "refused" }, isError: true };
  }
  const text =
    `Outcome unknown: Agent Bank did not give a final answer, so this spend may or may not have settled. ` +
    `Retry spend_request with idempotencyKey "${idempotencyKey}" (the same key is never debited twice) or check receipt_lookup.`;
  return { content: [{ type: "text", text }], structuredContent: { idempotencyKey, outcome: "unknown" }, isError: true };
}

export function describePlan(plan: PlanView): string {
  if (plan.revoked) return `Plan ${plan.planId} is revoked: no agent can spend from it.`;
  const who = plan.agent.handle ? `${plan.agent.handle} (${plan.agent.signer})` : plan.agent.signer;
  const resets = new Date(plan.periodEnd * 1000).toISOString();
  return [
    `Plan ${plan.planId} · ${plan.stock.symbol} weekly allowance on Base Sepolia (test USDC).`,
    `${usdc(plan.remaining)} of ${usdc(plan.weeklyCap)} left this week; resets ${resets}. Unspent allowance does not carry over.`,
    `Current agent: ${who}, plan version ${plan.version}.`,
  ].join("\n");
}

export function describeRequest(r: RequestView): string {
  const amount = `${usdc(r.amount)} test USDC`;
  switch (r.status) {
    case "confirmed": {
      const fill = r.paperFill ? ` ${r.paperFill.label}: ${r.paperFill.display} ${r.paperFill.symbol} at $${r.paperFill.priceDisplay} (paper only, not held).` : "";
      return `Settled ${amount} on Base Sepolia. Transaction: ${r.execution?.explorerUrl ?? "pending"}.${fill} Request ${r.id}.`;
    }
    case "refused":
      return `Refused (${r.reason ?? "policy"}): ${r.message ?? "the bank refused the request"}. Nothing was debited. Request ${r.id}.`;
    case "skipped":
      return `${r.message ?? "Skipped: no usable market data."} Request ${r.id}.`;
    case "reverted":
      return `The transaction reverted on chain; nothing was debited. Request ${r.id}.`;
    default:
      return `Request ${r.id} for ${amount} is ${r.status.replace("_", " ")}; check again with receipt_lookup.`;
  }
}

function describeReceipts(receipts: readonly ReceiptView[]): string {
  const live = receipts.filter((r) => !r.superseded);
  if (live.length === 0) return "No settled spends on this plan yet.";
  return live.map((r) => `${usdc(r.amount)} test USDC · ${r.agent.handle ?? r.agent.signer} · v${r.version} · ${r.confirmed ? "confirmed" : "confirming"} · ${r.explorerUrl}`).join("\n");
}

export async function budgetLookup(deps: ToolDeps, args: { planId?: string | undefined }): Promise<ToolResult> {
  try {
    const plan = await deps.client.getPlan(resolvePlan(deps, args.planId));
    return ok(describePlan(plan), { plan });
  } catch (err) {
    return failure(err);
  }
}

export async function spendRequest(
  deps: ToolDeps,
  args: { planId?: string | undefined; amountUsdc: string; idempotencyKey?: string | undefined; purpose?: string | undefined },
): Promise<ToolResult> {
  let planId: bigint;
  let amount: bigint;
  try {
    planId = resolvePlan(deps, args.planId);
    amount = parseUnits(args.amountUsdc, USDC_DECIMALS);
    if (amount <= 0n) throw new ToolInputError("amountUsdc must be more than zero");
  } catch (err) {
    return failure(err);
  }
  const idempotencyKey = args.idempotencyKey ?? deps.newIdempotencyKey?.() ?? `mcp-${randomUUID()}`;
  try {
    const request = await deps.client.requestSpend({ agent: deps.agent, planId, amount, idempotencyKey, ...(args.purpose ? { purpose: args.purpose } : {}) });
    return ok(describeRequest(request), { request, idempotencyKey });
  } catch (err) {
    return spendFailure(err, idempotencyKey);
  }
}

export async function receiptLookup(deps: ToolDeps, args: { requestId?: string | undefined; planId?: string | undefined }): Promise<ToolResult> {
  try {
    if (args.requestId) {
      const request = await deps.client.getRequest(args.requestId);
      return ok(describeRequest(request), { request });
    }
    const receipts = await deps.client.listPlanReceipts(resolvePlan(deps, args.planId));
    return ok(describeReceipts(receipts), { receipts });
  } catch (err) {
    return failure(err);
  }
}

export function registerTools(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    "budget_lookup",
    { title: "Check allowance", description: "How much of this week's Stock Allowance is left, who the current agent is, and when it resets.", inputSchema: inputs.budget_lookup },
    (args) => budgetLookup(deps, args),
  );
  server.registerTool(
    "spend_request",
    {
      title: "Request a spend",
      description:
        "Ask the bank to spend test USDC from the owner's weekly TSLAc allowance. The bank checks the cap, the current agent and live market data, then settles on Base Sepolia or explains the refusal. Reuse idempotencyKey on retry.",
      inputSchema: inputs.spend_request,
    },
    (args) => spendRequest(deps, args),
  );
  server.registerTool(
    "receipt_lookup",
    { title: "Look up receipts", description: "Look up one request by ID, or list a plan's settled spends with explorer links.", inputSchema: inputs.receipt_lookup },
    (args) => receiptLookup(deps, args),
  );
}
