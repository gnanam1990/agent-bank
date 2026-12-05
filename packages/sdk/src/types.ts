import { z } from "zod";

// The account API's JSON contract. The bank produces these shapes; the SDK, MCP server and dashboard validate
// them at the boundary. Token amounts are decimal strings of base units; times are unix seconds (UTC).

const uintString = z.string().regex(/^(0|[1-9][0-9]*)$/);
const intString = z.string().regex(/^-?(0|[1-9][0-9]*)$/);
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const agentRefSchema = z.object({
  signer: addr,
  handle: z.string().nullable(),
  displayName: z.string().nullable(),
});
export type AgentRef = z.infer<typeof agentRefSchema>;

export const pendingActionSchema = z.object({
  id: z.string(),
  kind: z.enum(["handover", "revoke"]),
  status: z.enum(["prepared", "submitted", "confirmed", "failed", "cancelled"]),
  newSigner: addr.nullable(),
  txHash: hex.nullable(),
  createdAt: z.number().int(),
});
export type PendingAction = z.infer<typeof pendingActionSchema>;

export const planViewSchema = z.object({
  planId: uintString,
  chainId: z.number().int(),
  plansContract: addr,
  owner: addr,
  agent: agentRefSchema,
  version: z.number().int(),
  revoked: z.boolean(),
  payee: addr,
  stock: z.object({ token: addr, symbol: z.string(), feed: addr, sourceChainId: z.number().int() }),
  token: z.object({ address: addr, symbol: z.string(), decimals: z.number().int() }),
  weeklyCap: uintString,
  anchor: z.number().int(),
  expiry: z.number().int(),
  period: uintString,
  periodStart: z.number().int(),
  periodEnd: z.number().int(),
  spentThisPeriod: uintString,
  remaining: uintString,
  walletBalance: uintString,
  sourceBlock: uintString,
  readAt: z.number().int(),
  pendingActions: z.array(pendingActionSchema),
});
export type PlanView = z.infer<typeof planViewSchema>;

export const observationViewSchema = z.object({
  source: z.enum(["live", "fixture"]),
  fixtureLabel: z.string().nullable(),
  symbol: z.string(),
  token: addr,
  feed: addr,
  sourceChainId: z.number().int(),
  roundId: uintString,
  price: intString,
  priceDecimals: z.number().int(),
  priceDisplay: z.string(),
  multiplier: z.string(),
  paused: z.boolean(),
  sourceTimestamp: z.number().int(),
  observedAt: z.number().int(),
  sourceAgeSec: z.number().int(),
  maxSourceAgeSec: z.number().int(),
  /** True when the rehearsal override treated the New York market session as open. */
  sessionOverride: z.boolean(),
  decision: z.enum(["proceed", "skip"]),
  reasons: z.array(z.string()),
  signed: z.boolean(),
  signatureExpiry: z.number().int().nullable(),
});
export type ObservationView = z.infer<typeof observationViewSchema>;

export const paperFillSchema = z.object({
  simulated: z.literal(true),
  label: z.literal("Simulated stock purchase"),
  symbol: z.string(),
  quantity: uintString,
  decimals: z.number().int(),
  display: z.string(),
  priceDisplay: z.string(),
  spend: uintString,
});
export type PaperFillView = z.infer<typeof paperFillSchema>;

export const executionSchema = z.object({
  txHash: hex,
  status: z.enum(["submitted", "confirmed", "reverted", "unknown"]),
  blockNumber: uintString.nullable(),
  explorerUrl: z.string(),
  revertReason: z.string().nullable(),
});

export const requestStatusSchema = z.enum([
  "received",
  "skipped",
  "refused",
  "submitted",
  "confirmed",
  "reverted",
  "pending_reconciliation",
]);
export type RequestStatus = z.infer<typeof requestStatusSchema>;

export const requestViewSchema = z.object({
  id: z.string(),
  planId: uintString,
  idempotencyKey: z.string(),
  requestId: hex,
  amount: uintString,
  purpose: z.string().nullable(),
  agent: agentRefSchema,
  version: z.number().int(),
  period: uintString,
  status: requestStatusSchema,
  blockedBy: z.enum(["policy", "market_data", "simulation", "chain"]).nullable(),
  reason: z.string().nullable(),
  message: z.string().nullable(),
  requested: uintString.nullable(),
  available: uintString.nullable(),
  observation: observationViewSchema.nullable(),
  execution: executionSchema.nullable(),
  paperFill: paperFillSchema.nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type RequestView = z.infer<typeof requestViewSchema>;

export const receiptViewSchema = z.object({
  chainId: z.number().int(),
  txHash: hex,
  logIndex: z.number().int(),
  blockNumber: uintString,
  blockHash: hex,
  planId: uintString,
  requestId: hex,
  agent: agentRefSchema,
  version: z.number().int(),
  period: uintString,
  amount: uintString,
  recipient: addr,
  stock: addr,
  roundId: uintString,
  price: intString,
  confirmed: z.boolean(),
  superseded: z.boolean(),
  explorerUrl: z.string(),
  requestRef: z.string().nullable(),
  paperFill: paperFillSchema.nullable(),
});
export type ReceiptView = z.infer<typeof receiptViewSchema>;

export const mandateEventSchema = z.object({
  kind: z.enum(["created", "replaced", "revoked"]),
  planId: uintString,
  oldSigner: addr.nullable(),
  newSigner: addr.nullable(),
  version: z.number().int(),
  txHash: hex,
  blockNumber: uintString,
  confirmed: z.boolean(),
  superseded: z.boolean(),
  explorerUrl: z.string(),
});
export type MandateEvent = z.infer<typeof mandateEventSchema>;

export const preparedCallSchema = z.object({
  chainId: z.number().int(),
  from: addr,
  to: addr,
  data: hex,
  value: z.literal("0"),
  description: z.string(),
});
export type PreparedCall = z.infer<typeof preparedCallSchema>;

export const preparedActionSchema = z.object({
  action: pendingActionSchema,
  call: preparedCallSchema,
  expiresAt: z.number().int(),
});
export type PreparedAction = z.infer<typeof preparedActionSchema>;

export const statementSchema = z.object({
  owner: addr,
  plans: z.array(planViewSchema),
  requests: z.array(requestViewSchema),
  receipts: z.array(receiptViewSchema),
  mandateEvents: z.array(mandateEventSchema),
});
export type Statement = z.infer<typeof statementSchema>;

export const publicAgentProfileSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
  photoUrl: z.string().nullable(),
  trustLevel: z.literal("New"),
  loanHistory: z.literal("No loan history"),
  createdAt: z.number().int(),
});
export type PublicAgentProfile = z.infer<typeof publicAgentProfileSchema>;

export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const webhookEventTypeSchema = z.enum(["payment.settled", "plan.skipped", "mandate.changed"]);
export type WebhookEventType = z.infer<typeof webhookEventTypeSchema>;

export const webhookEventSchema = z.object({
  id: z.string(),
  type: webhookEventTypeSchema,
  version: z.literal(1),
  createdAt: z.number().int(),
  owner: addr,
  sequence: z.number().int(),
  /** Owner-scoped reference; fetch GET /v1/requests/{id} or /v1/plans/{id} for current state. */
  resource: z.object({ kind: z.enum(["request", "plan"]), id: z.string() }),
  data: z.record(z.string(), z.unknown()),
});
export type WebhookEvent = z.infer<typeof webhookEventSchema>;
