import {
  apiErrorSchema,
  pendingActionSchema,
  planViewSchema,
  preparedActionSchema,
  publicAgentProfileSchema,
  statementSchema,
  type PendingAction,
  type PlanView,
  type PreparedAction,
  type PublicAgentProfile,
  type ReceiptView,
  type Statement,
  type WebhookEvent,
} from "@agent-bank/sdk";
import type { z } from "zod";
import {
  agentsResponseSchema,
  challengeResponseSchema,
  eventsResponseSchema,
  meResponseSchema,
  planPrepareSchema,
  plansResponseSchema,
  receiptsResponseSchema,
  registeredAgentSchema,
  verifyResponseSchema,
  walletPrepareSchema,
  webhookCreatedSchema,
  webhookRotatedSchema,
  webhooksResponseSchema,
  type Agent,
  type ChallengeResponse,
  type MeResponse,
  type PlanPrepare,
  type RegisteredAgent,
  type VerifyResponse,
  type WalletPrepare,
  type WebhookCreated,
  type WebhookEndpoint,
  type WebhookRotated,
} from "./schemas";

/** Every failure of a bank call: HTTP errors, unreachable bank and responses that break the contract. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface BankApiOptions {
  readonly baseUrl: string;
  readonly fetch?: FetchLike;
  readonly getToken?: () => string | null;
  /** Called when an authenticated call gets 401 (expired or unknown session). */
  readonly onUnauthorized?: () => void;
}

export interface RegisterAgentInput {
  readonly handle: string;
  readonly displayName: string;
  readonly signer: string;
  readonly photoUrl?: string;
}

export interface PreparePlanInput {
  readonly agentHandle: string;
  readonly weeklyCap: string;
  readonly payee?: string;
  readonly durationDays?: number;
}

export interface BankApi {
  authChallenge(account: string, eoa: string): Promise<ChallengeResponse>;
  authVerify(nonce: string, signature: string): Promise<VerifyResponse>;
  me(): Promise<MeResponse>;
  prepareWallet(from: string): Promise<WalletPrepare>;
  registerAgent(input: RegisterAgentInput): Promise<RegisteredAgent>;
  listAgents(): Promise<readonly Agent[]>;
  listPlans(): Promise<readonly PlanView[]>;
  preparePlan(input: PreparePlanInput): Promise<PlanPrepare>;
  getPlan(planId: string): Promise<PlanView>;
  planReceipts(planId: string): Promise<readonly ReceiptView[]>;
  prepareHandover(planId: string, newAgentHandle: string): Promise<PreparedAction>;
  prepareRevoke(planId: string): Promise<PreparedAction>;
  markSubmitted(actionId: string, txHash: string): Promise<PendingAction>;
  cancelAction(actionId: string): Promise<PendingAction>;
  statement(): Promise<Statement>;
  listWebhooks(): Promise<readonly WebhookEndpoint[]>;
  createWebhook(url: string): Promise<WebhookCreated>;
  rotateWebhook(endpointId: string): Promise<WebhookRotated>;
  listEvents(): Promise<readonly WebhookEvent[]>;
  publicAgent(handle: string): Promise<PublicAgentProfile>;
}

interface CallSpec<T> {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly schema: z.ZodType<T>;
  readonly body?: unknown;
  readonly auth?: boolean;
}

const seg = encodeURIComponent;

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function errorFrom(status: number, json: unknown): ApiError {
  const parsed = apiErrorSchema.safeParse(json);
  if (parsed.success) return new ApiError(status, parsed.data.error.code, parsed.data.error.message);
  return new ApiError(status, "http_error", `The bank answered HTTP ${status}.`);
}

export function createBankApi(options: BankApiOptions): BankApi {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const doFetch: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function call<T>(spec: CallSpec<T>): Promise<T> {
    const needsAuth = spec.auth ?? true;
    const headers: Record<string, string> = { accept: "application/json" };
    const token = needsAuth ? options.getToken?.() : null;
    if (token) headers.authorization = `Bearer ${token}`;
    if (spec.body !== undefined) headers["content-type"] = "application/json";
    const init: RequestInit = { method: spec.method, headers };
    if (spec.body !== undefined) init.body = JSON.stringify(spec.body);

    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${spec.path}`, init);
    } catch {
      throw new ApiError(0, "network_error", `Could not reach the bank at ${baseUrl}. Is it running?`);
    }
    const json = await readJson(response);
    if (!response.ok) {
      if (response.status === 401 && needsAuth) options.onUnauthorized?.();
      throw errorFrom(response.status, json);
    }
    const parsed = spec.schema.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "unexpected shape";
      throw new ApiError(response.status, "schema_mismatch", `The bank's response to ${spec.method} ${spec.path} did not match the contract (${where}).`);
    }
    return parsed.data;
  }

  return {
    authChallenge: (account, eoa) =>
      call({ method: "POST", path: "/v1/auth/challenge", schema: challengeResponseSchema, body: { account, eoa }, auth: false }),
    authVerify: (nonce, signature) =>
      call({ method: "POST", path: "/v1/auth/verify", schema: verifyResponseSchema, body: { nonce, signature }, auth: false }),
    me: () => call({ method: "GET", path: "/v1/me", schema: meResponseSchema }),
    prepareWallet: (from) => call({ method: "POST", path: "/v1/wallets/prepare", schema: walletPrepareSchema, body: { from }, auth: false }),
    registerAgent: (input) => call({ method: "POST", path: "/v1/agents", schema: registeredAgentSchema, body: input }),
    listAgents: async () => (await call({ method: "GET", path: "/v1/agents", schema: agentsResponseSchema })).agents,
    listPlans: async () => (await call({ method: "GET", path: "/v1/plans", schema: plansResponseSchema })).plans,
    preparePlan: (input) => call({ method: "POST", path: "/v1/plans/prepare", schema: planPrepareSchema, body: input }),
    getPlan: (planId) => call({ method: "GET", path: `/v1/plans/${seg(planId)}`, schema: planViewSchema }),
    planReceipts: async (planId) =>
      (await call({ method: "GET", path: `/v1/plans/${seg(planId)}/receipts`, schema: receiptsResponseSchema })).receipts,
    prepareHandover: (planId, newAgentHandle) =>
      call({ method: "POST", path: `/v1/plans/${seg(planId)}/handover`, schema: preparedActionSchema, body: { newAgentHandle } }),
    prepareRevoke: (planId) => call({ method: "POST", path: `/v1/plans/${seg(planId)}/revoke`, schema: preparedActionSchema, body: {} }),
    markSubmitted: (actionId, txHash) =>
      call({ method: "POST", path: `/v1/actions/${seg(actionId)}/submitted`, schema: pendingActionSchema, body: { txHash } }),
    cancelAction: (actionId) => call({ method: "POST", path: `/v1/actions/${seg(actionId)}/cancel`, schema: pendingActionSchema }),
    statement: () => call({ method: "GET", path: "/v1/statement", schema: statementSchema }),
    listWebhooks: async () => (await call({ method: "GET", path: "/v1/webhooks", schema: webhooksResponseSchema })).endpoints,
    createWebhook: (url) => call({ method: "POST", path: "/v1/webhooks", schema: webhookCreatedSchema, body: { url } }),
    rotateWebhook: (endpointId) => call({ method: "POST", path: `/v1/webhooks/${seg(endpointId)}/rotate`, schema: webhookRotatedSchema }),
    listEvents: async () => (await call({ method: "GET", path: "/v1/events", schema: eventsResponseSchema })).events,
    publicAgent: (handle) => call({ method: "GET", path: `/v1/public/agents/${seg(handle)}`, schema: publicAgentProfileSchema, auth: false }),
  };
}
