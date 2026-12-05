import { PINNED_STOCK, formatFixed } from "@agent-bank/market-data";
import {
  periodBounds,
  type AgentRef,
  type MandateEvent,
  type ObservationView,
  type PaperFillView,
  type PendingAction,
  type PlanView,
  type ReceiptView,
  type RequestStatus,
  type RequestView,
} from "@agent-bank/sdk";
import type { PlanSnapshot } from "./chain/ports.js";
import type { ChainEventRow, OwnerActionRow, PaperFillRow, RequestRow, Store } from "./db/store.js";
import type { MarketQuote } from "./market.js";

/** Decimals the simulated stock quantity is expressed in. Paper quantities are never custody balances. */
export const PAPER_DECIMALS = 9;

export interface ViewContext {
  readonly store: Store;
  readonly chainId: number;
  readonly plansAddress: string;
  readonly explorerUrl: string;
  readonly token: { readonly address: string; readonly symbol: string; readonly decimals: number };
}

export function txUrl(ctx: ViewContext, hash: string): string {
  return `${ctx.explorerUrl}/tx/${hash}`;
}

export function formatUsdc(amount: bigint): string {
  return formatFixed(amount, 6, 2);
}

export function agentRef(store: Store, owner: string, signer: string): AgentRef {
  const agent = store.findAgentBySigner(owner, signer);
  return { signer, handle: agent?.handle ?? null, displayName: agent?.display_name ?? null };
}

export function observationView(quote: MarketQuote): ObservationView | null {
  if (quote.kind === "unavailable") return null;
  const { reading: r, assessment: a, refusal, signed } = quote.record;
  const reasons: string[] = [...a.reasons];
  if (refusal && refusal !== "skip") reasons.push(refusal);
  return {
    source: r.source,
    fixtureLabel: r.fixtureLabel ?? null,
    symbol: r.symbol,
    token: r.token,
    feed: r.feed,
    sourceChainId: r.sourceChainId,
    roundId: r.roundId.toString(),
    price: r.answer.toString(),
    priceDecimals: r.priceDecimals,
    priceDisplay: formatFixed(r.answer, r.priceDecimals, 2),
    multiplier: formatFixed(r.multiplierWad, 18, 2),
    paused: r.paused,
    sourceTimestamp: r.sourceTimestamp,
    observedAt: r.observedAt,
    sourceAgeSec: a.sourceAgeSec,
    maxSourceAgeSec: quote.policy.maxSourceAgeSec,
    sessionOverride: quote.policy.session.alwaysOpen,
    decision: a.decision,
    reasons,
    signed: signed !== undefined,
    signatureExpiry: signed?.signatureExpiry ?? null,
  };
}

export function paperFillView(row: PaperFillRow): PaperFillView {
  return {
    simulated: true,
    label: "Simulated stock purchase",
    symbol: row.symbol,
    quantity: row.quantity,
    decimals: row.decimals,
    display: formatFixed(BigInt(row.quantity), row.decimals, 6),
    priceDisplay: formatFixed(BigInt(row.price), row.price_decimals, 2),
    spend: row.spend,
  };
}

function eventOwner(store: Store, e: ChainEventRow): string | undefined {
  return e.owner ?? store.planOwner(e.plan_id);
}

/**
 * The canonical, non-superseded Spent event for a request, if the chain has one. It must be the request owner's:
 * the request ID is hash(planId, idempotencyKey), which another owner's agent can reproduce on a refused request.
 */
function spentEventFor(store: Store, row: RequestRow): ChainEventRow | undefined {
  return store
    .listEvents({ planIds: [row.plan_id], names: ["Spent"] })
    .find(
      (e) =>
        e.superseded === 0 &&
        (JSON.parse(e.args) as { requestId?: string }).requestId?.toLowerCase() === row.request_id.toLowerCase() &&
        eventOwner(store, e)?.toLowerCase() === row.owner.toLowerCase(),
    );
}

export function requestView(ctx: ViewContext, row: RequestRow): RequestView {
  const spent = spentEventFor(ctx.store, row);
  const fill = spent && spent.confirmed === 1 ? ctx.store.findPaperFill(spent.event_key) : undefined;
  return {
    id: row.id,
    planId: row.plan_id,
    idempotencyKey: row.idempotency_key,
    requestId: row.request_id,
    amount: row.amount,
    purpose: row.purpose,
    agent: agentRef(ctx.store, row.owner, row.agent_signer),
    version: row.version,
    period: row.period,
    status: row.status as RequestStatus,
    blockedBy: row.blocked_by as RequestView["blockedBy"],
    reason: row.reason,
    message: row.message,
    requested: row.requested,
    available: row.available,
    observation: row.observation ? (JSON.parse(row.observation) as ObservationView) : null,
    execution: row.tx_hash
      ? {
          txHash: row.tx_hash,
          status: (row.tx_status ?? "submitted") as "submitted" | "confirmed" | "reverted" | "unknown",
          blockNumber: row.block_number,
          explorerUrl: txUrl(ctx, row.tx_hash),
          revertReason: row.revert_reason,
        }
      : null,
    paperFill: fill ? paperFillView(fill) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface SpentArgs {
  planId: string;
  requestId: string;
  signer: string;
  version: number;
  period: string;
  amount: string;
  recipient: string;
  stock: string;
  roundId: string;
  price: string;
}

export function receiptView(ctx: ViewContext, row: ChainEventRow): ReceiptView {
  const a = JSON.parse(row.args) as SpentArgs;
  const owner = eventOwner(ctx.store, row) ?? "";
  const request = owner ? ctx.store.findRequestByChainId(owner, row.plan_id, a.requestId.toLowerCase()) : undefined;
  const fill = row.confirmed === 1 ? ctx.store.findPaperFill(row.event_key) : undefined;
  return {
    chainId: row.chain_id,
    txHash: row.tx_hash,
    logIndex: row.log_index,
    blockNumber: String(row.block_number),
    blockHash: row.block_hash,
    planId: row.plan_id,
    requestId: a.requestId,
    agent: agentRef(ctx.store, owner, a.signer),
    version: Number(a.version),
    period: String(a.period),
    amount: String(a.amount),
    recipient: a.recipient,
    stock: a.stock,
    roundId: String(a.roundId),
    price: String(a.price),
    confirmed: row.confirmed === 1,
    superseded: row.superseded === 1,
    explorerUrl: txUrl(ctx, row.tx_hash),
    requestRef: request?.id ?? null,
    paperFill: fill ? paperFillView(fill) : null,
  };
}

export function mandateEventView(ctx: ViewContext, row: ChainEventRow): MandateEvent {
  const a = JSON.parse(row.args) as Record<string, string | number>;
  const kind = row.name === "PlanCreated" ? "created" : row.name === "AgentReplaced" ? "replaced" : "revoked";
  return {
    kind,
    planId: row.plan_id,
    oldSigner: kind === "replaced" ? String(a.oldSigner) : kind === "revoked" ? String(a.lastSigner) : null,
    newSigner: kind === "created" ? String(a.signer) : kind === "replaced" ? String(a.newSigner) : null,
    version: kind === "created" ? 1 : Number(a.version),
    txHash: row.tx_hash,
    blockNumber: String(row.block_number),
    confirmed: row.confirmed === 1,
    superseded: row.superseded === 1,
    explorerUrl: txUrl(ctx, row.tx_hash),
  };
}

export function pendingActionView(row: OwnerActionRow): PendingAction {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status as PendingAction["status"],
    newSigner: row.new_signer,
    txHash: row.tx_hash,
    createdAt: row.created_at,
  };
}

export function planView(ctx: ViewContext, planId: bigint, snap: PlanSnapshot, readAt: number): PlanView {
  const p = snap.plan;
  const bounds = periodBounds(p.anchor, snap.period);
  return {
    planId: planId.toString(),
    chainId: ctx.chainId,
    plansContract: ctx.plansAddress,
    owner: p.owner,
    agent: agentRef(ctx.store, p.owner, p.signer),
    version: p.version,
    revoked: p.revoked,
    payee: p.payee,
    stock: { token: p.stock, symbol: PINNED_STOCK.symbol, feed: PINNED_STOCK.feed, sourceChainId: 8453 },
    token: ctx.token,
    weeklyCap: p.weeklyCap.toString(),
    anchor: p.anchor,
    expiry: p.expiry,
    period: snap.period.toString(),
    periodStart: bounds.start,
    periodEnd: bounds.end,
    spentThisPeriod: snap.spent.toString(),
    remaining: snap.remaining.toString(),
    walletBalance: snap.walletBalance.toString(),
    sourceBlock: snap.blockNumber.toString(),
    readAt,
    pendingActions: ctx.store.listOpenOwnerActions(planId.toString()).map(pendingActionView),
  };
}
