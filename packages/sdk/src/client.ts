import type { LocalAccount } from "viem";
import { z } from "zod";
import { requestIdFor, signSpendRequest, spendRequestToWire, type SpendRequest } from "./protocol.js";
import {
  apiErrorSchema,
  planViewSchema,
  preparedActionSchema,
  publicAgentProfileSchema,
  receiptViewSchema,
  requestViewSchema,
  statementSchema,
  type PlanView,
  type PreparedAction,
  type PublicAgentProfile,
  type ReceiptView,
  type RequestView,
  type Statement,
} from "./types.js";

export class BankApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BankApiError";
  }
}

export interface BankClientOptions {
  readonly baseUrl: string;
  /** Agent or owner API key. Omit for public endpoints only. */
  readonly apiKey?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /** Extra attempts after a network error, timeout or 502/503/504. Each retry resends the identical body. */
  readonly retries?: number;
  readonly nowSec?: () => number;
}

export interface SpendInput {
  readonly agent: LocalAccount;
  readonly planId: bigint;
  /** Test-token base units (test USDC has 6 decimals). */
  readonly amount: bigint;
  readonly idempotencyKey: string;
  readonly purpose?: string;
  /** "fixture:stale" replays the labelled stale-data fixture; it can never produce a debit. */
  readonly marketData?: "live" | "fixture:stale";
  readonly expiresInSec?: number;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

export class BankClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly nowSec: () => number;

  constructor(private readonly options: BankClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.fetchFn = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.retries = options.retries ?? 2;
    this.nowSec = options.nowSec ?? (() => Math.floor(Date.now() / 1000));
  }

  getPlan(planId: bigint): Promise<PlanView> {
    return this.call("GET", `/v1/plans/${planId}`, planViewSchema);
  }

  listPlanReceipts(planId: bigint): Promise<ReceiptView[]> {
    return this.call("GET", `/v1/plans/${planId}/receipts`, z.object({ receipts: z.array(receiptViewSchema) })).then((r) => r.receipts);
  }

  getRequest(id: string): Promise<RequestView> {
    return this.call("GET", `/v1/requests/${encodeURIComponent(id)}`, requestViewSchema);
  }

  getStatement(): Promise<Statement> {
    return this.call("GET", "/v1/statement", statementSchema);
  }

  getPublicAgent(handle: string): Promise<PublicAgentProfile> {
    return this.call("GET", `/v1/public/agents/${encodeURIComponent(handle)}`, publicAgentProfileSchema);
  }

  /** Owner only. from is the owner's signing key; a dashboard session supplies it when omitted. */
  prepareHandover(planId: bigint, newAgentHandle: string, from?: string): Promise<PreparedAction> {
    return this.call("POST", `/v1/plans/${planId}/handover`, preparedActionSchema, { newAgentHandle, ...(from ? { from } : {}) });
  }

  /**
   * Sign a spend request for the plan's current terms and submit it once. Retries resend the same signed body
   * under the same idempotency key, so a timeout after broadcast still yields one request and one debit.
   */
  async requestSpend(input: SpendInput): Promise<RequestView> {
    const plan = await this.getPlan(input.planId);
    const request: SpendRequest = {
      planId: input.planId,
      version: plan.version,
      stock: plan.stock.token as `0x${string}`,
      amount: input.amount,
      period: BigInt(plan.period),
      recipient: plan.payee as `0x${string}`,
      expiry: this.nowSec() + (input.expiresInSec ?? 600),
      requestId: requestIdFor(input.planId, input.idempotencyKey),
    };
    const signature = await signSpendRequest(input.agent, { chainId: plan.chainId, plansContract: plan.plansContract as `0x${string}` }, request);
    const body = {
      request: spendRequestToWire(request),
      signature,
      idempotencyKey: input.idempotencyKey,
      purpose: input.purpose ?? null,
      marketData: input.marketData ?? "live",
    };
    return this.call("POST", "/v1/requests", requestViewSchema, body, { "Idempotency-Key": input.idempotencyKey });
  }

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json", ...extraHeaders };
    if (this.options.apiKey) headers.authorization = `Bearer ${this.options.apiKey}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (payload !== undefined) headers["content-type"] = "application/json";

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      let response: Response;
      try {
        response = await this.fetchFn(`${this.baseUrl}${path}`, {
          method,
          headers,
          ...(payload !== undefined ? { body: payload } : {}),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        lastError = err;
        continue;
      }
      if (RETRYABLE_STATUS.has(response.status) && attempt < this.retries) {
        lastError = new BankApiError(response.status, "unavailable", `HTTP ${response.status}`);
        continue;
      }
      const json: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const parsed = apiErrorSchema.safeParse(json);
        const code = parsed.success ? parsed.data.error.code : "http_error";
        const message = parsed.success ? parsed.data.error.message : `HTTP ${response.status}`;
        throw new BankApiError(response.status, code, message);
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new BankApiError(response.status, "bad_response", `unexpected response from ${path}`);
      return parsed.data;
    }
    throw lastError instanceof Error ? lastError : new Error(`request to ${path} failed`);
  }
}
