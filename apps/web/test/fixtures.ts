import {
  observationViewSchema,
  planViewSchema,
  receiptViewSchema,
  requestViewSchema,
  statementSchema,
  type ObservationView,
  type PlanView,
  type ReceiptView,
  type RequestView,
  type Statement,
} from "@agent-bank/sdk";

export const OWNER = "0x1111111111111111111111111111111111111111";
export const EOA = "0x2222222222222222222222222222222222222222";
export const SIGNER = "0x3333333333333333333333333333333333333333";
export const PAYEE = "0x4444444444444444444444444444444444444444";
export const TOKEN = "0x5555555555555555555555555555555555555555";
export const STOCK = "0x6666666666666666666666666666666666666666";
export const FEED = "0x7777777777777777777777777777777777777777";
export const TX = `0x${"ab".repeat(32)}`;
export const NOW = 1_765_000_000;

export function makePlan(overrides: Partial<PlanView> = {}): PlanView {
  return planViewSchema.parse({
    planId: "1",
    chainId: 84532,
    plansContract: "0x8888888888888888888888888888888888888888",
    owner: OWNER,
    agent: { signer: SIGNER, handle: "atlas", displayName: "Atlas" },
    version: 1,
    revoked: false,
    payee: PAYEE,
    stock: { token: STOCK, symbol: "bNVDA", feed: FEED, sourceChainId: 8453 },
    token: { address: TOKEN, symbol: "USDC", decimals: 6 },
    weeklyCap: "20000000",
    anchor: NOW - 86_400,
    expiry: NOW + 30 * 86_400,
    period: "0",
    periodStart: NOW - 86_400,
    periodEnd: NOW + 6 * 86_400,
    spentThisPeriod: "12000000",
    remaining: "8000000",
    walletBalance: "50000000",
    sourceBlock: "123456",
    readAt: NOW - 3,
    pendingActions: [],
    ...overrides,
  });
}

export function makeObservation(overrides: Partial<ObservationView> = {}): ObservationView {
  return observationViewSchema.parse({
    source: "fixture",
    fixtureLabel: "stale-weekend-close",
    symbol: "bNVDA",
    token: STOCK,
    feed: FEED,
    sourceChainId: 8453,
    roundId: "42",
    price: "18012000000",
    priceDecimals: 8,
    priceDisplay: "$180.12",
    multiplier: "1",
    paused: false,
    sourceTimestamp: NOW - 7_200,
    observedAt: NOW,
    sourceAgeSec: 7_200,
    maxSourceAgeSec: 900,
    sessionOverride: true,
    decision: "skip",
    reasons: ["source is older than 15 minutes"],
    signed: false,
    signatureExpiry: null,
    ...overrides,
  });
}

export function makeRequest(overrides: Partial<RequestView> = {}): RequestView {
  return requestViewSchema.parse({
    id: "req_1",
    planId: "1",
    idempotencyKey: "idem-1",
    requestId: `0x${"cd".repeat(32)}`,
    amount: "10000000",
    purpose: "Weekly buy",
    agent: { signer: SIGNER, handle: "atlas", displayName: "Atlas" },
    version: 1,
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
    createdAt: NOW - 60,
    updatedAt: NOW - 50,
    ...overrides,
  });
}

export function makeReceipt(overrides: Partial<ReceiptView> = {}): ReceiptView {
  return receiptViewSchema.parse({
    chainId: 84532,
    txHash: TX,
    logIndex: 0,
    blockNumber: "123450",
    blockHash: `0x${"ef".repeat(32)}`,
    planId: "1",
    requestId: `0x${"cd".repeat(32)}`,
    agent: { signer: SIGNER, handle: "atlas", displayName: "Atlas" },
    version: 1,
    period: "0",
    amount: "5000000",
    recipient: PAYEE,
    stock: STOCK,
    roundId: "42",
    price: "18012000000",
    confirmed: true,
    superseded: false,
    explorerUrl: `https://sepolia.basescan.org/tx/${TX}`,
    requestRef: "req_1",
    paperFill: {
      simulated: true,
      label: "Simulated stock purchase",
      symbol: "bNVDA",
      quantity: "27758",
      decimals: 6,
      display: "0.027758",
      priceDisplay: "$180.12",
      spend: "5000000",
    },
    ...overrides,
  });
}

export function makeStatement(overrides: Partial<Statement> = {}): Statement {
  return statementSchema.parse({
    owner: OWNER,
    plans: [makePlan()],
    requests: [makeRequest()],
    receipts: [makeReceipt()],
    mandateEvents: [],
    ...overrides,
  });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
