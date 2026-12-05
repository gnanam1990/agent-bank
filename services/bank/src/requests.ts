import { createHash, randomUUID } from "node:crypto";
import { PINNED_STOCK, type ObservationBinding, type ObservationRecord } from "@agent-bank/market-data";
import { assertIdempotencyKey, recoverSpendRequestSigner, requestIdFor, spendRequestToWire, type SpendRequest } from "@agent-bank/sdk";
import { getAddress, type Address, type Hex } from "viem";
import type { PlanSnapshot, PlansChain } from "./chain/ports.js";
import { isUniqueViolation, type RequestRow, type Store } from "./db/store.js";
import type { MarketData, MarketMode } from "./market.js";
import { enqueueEvent } from "./outbox.js";
import { formatUsdc, observationView } from "./views.js";
import { HttpError } from "./errors.js";

export class RequestError extends HttpError {}

export interface AgentCaller {
  readonly owner: Address;
  readonly agentId: string;
  readonly signer: Address;
}

export interface SubmitInput {
  readonly request: SpendRequest;
  readonly signature: Hex;
  readonly idempotencyKey: string;
  readonly purpose: string | null;
  readonly marketData: MarketMode;
}

export interface RequestServiceDeps {
  readonly store: Store;
  readonly chain: PlansChain;
  readonly market: MarketData;
  readonly receiptTimeoutMs: number;
  readonly nowSec: () => number;
  /** Seconds after a failed broadcast before an unused request ID is declared not sent. */
  readonly broadcastGraceSec?: number;
}

const OPERATION = "spend";
const MAX_PURPOSE_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 300;
const DEFAULT_BROADCAST_GRACE_SEC = 120;
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** Fixed texts for agents: raw RPC errors can carry a keyed RPC URL, so they are never stored on the request. */
const PROCESSING_ERROR_TEXT = "The bank could not finish processing this request; it will be reconciled from the chain.";
const BROADCAST_ERROR_TEXT = "The relay could not broadcast yet; it will be reconciled from the chain.";
const SETTLED: Pick<RequestRow, "blocked_by" | "reason" | "message"> = { blocked_by: null, reason: null, message: null };

type SignedObservation = NonNullable<ObservationRecord["signed"]>;
type Decision = Partial<Omit<RequestRow, "id">> & { status: RequestRow["status"] };

function refuse(reason: string, message: string, extra: Partial<RequestRow> = {}): Decision {
  return { status: "refused", blocked_by: "policy", reason, message, ...extra };
}

/**
 * Accepts an agent's signed spend request once per idempotency key and carries it to a chain outcome:
 * a policy refusal, a market-data skip, a simulation refusal, or a relayed debit. Requests for one plan are
 * processed one at a time, so two requests racing for the last of the allowance cannot both pass the checks.
 */
export class RequestService {
  private readonly queues = new Map<string, Promise<unknown>>();
  private sending: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: RequestServiceDeps) {}

  async submit(caller: AgentCaller, input: SubmitInput): Promise<{ row: RequestRow; created: boolean }> {
    const { store } = this.deps;
    validateInput(input);

    const payloadHash = hashPayload(input);
    const existing = store.findRequestByKey(caller.owner, OPERATION, input.idempotencyKey);
    if (existing) return { row: replay(existing, caller, payloadHash), created: false };

    const signer = await this.recoverCaller(caller, input);
    const row = this.newRow(caller, input, signer, payloadHash);
    try {
      store.insertRequest(row);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const raced = store.findRequestByKey(caller.owner, OPERATION, input.idempotencyKey);
      if (!raced) throw err;
      return { row: replay(raced, caller, payloadHash), created: false };
    }

    await this.serialize(row.plan_id, () => this.process(row, caller, input));
    return { row: store.findRequestById(row.id) ?? row, created: true };
  }

  /** Recover the outcome of submitted or uncertain requests from the chain. Safe to run repeatedly. */
  async reconcile(): Promise<void> {
    const rows = this.deps.store.listUnsettledRequests();
    const failures: unknown[] = [];
    for (const row of rows) {
      try {
        await this.reconcileOne(row);
      } catch (err) {
        failures.push(err); // one bad read must not hold back the other rows; reported below
      }
    }
    if (failures.length > 0) throw new AggregateError(failures, `reconcile failed for ${failures.length} of ${rows.length} requests`);
  }

  private async reconcileOne(row: RequestRow): Promise<void> {
    const { store, chain } = this.deps;
    const grace = this.deps.broadcastGraceSec ?? DEFAULT_BROADCAST_GRACE_SEC;
    const now = this.deps.nowSec();
    if (row.tx_hash) {
      const outcome = await chain.getReceipt(row.tx_hash as Hex);
      if (outcome?.status === "success") {
        store.updateRequest(row.id, { ...SETTLED, status: "confirmed", tx_status: "confirmed", block_number: outcome.blockNumber.toString(), updated_at: now });
        return;
      }
      if (outcome?.status === "reverted") {
        store.updateRequest(row.id, {
          status: "reverted",
          tx_status: "reverted",
          blocked_by: "chain",
          reason: "transaction_reverted",
          block_number: outcome.blockNumber.toString(),
          updated_at: now,
        });
        return;
      }
    }
    // The request ID is hash(planId, key), so a used ID proves nothing about a row whose owner does not own the plan.
    const snap = await chain.readPlan(BigInt(row.plan_id));
    if (!snap || !same(snap.plan.owner, row.owner)) {
      store.updateRequest(row.id, { status: "refused", blocked_by: "policy", reason: "plan_not_found", message: "No plan with this ID exists for this owner.", updated_at: now });
      return;
    }
    if (await chain.isRequestUsed(BigInt(row.plan_id), row.request_id as Hex)) {
      store.updateRequest(row.id, { ...SETTLED, status: "confirmed", tx_status: row.tx_hash ? "confirmed" : "unknown", updated_at: now });
    } else if (!row.tx_hash && now - row.updated_at > grace) {
      store.updateRequest(row.id, {
        status: "refused",
        blocked_by: "chain",
        reason: "broadcast_failed",
        message: "The relay could not broadcast; nothing was debited.",
        updated_at: now,
      });
    }
  }

  private async recoverCaller(caller: AgentCaller, input: SubmitInput): Promise<Address> {
    const { chain } = this.deps;
    let recovered: Address;
    try {
      recovered = await recoverSpendRequestSigner({ chainId: chain.chainId, plansContract: chain.plansAddress }, input.request, input.signature);
    } catch {
      throw new RequestError(400, "bad_signature", "signature does not recover");
    }
    if (!same(recovered, caller.signer)) {
      throw new RequestError(403, "signature_not_from_caller", "the request is not signed by the calling agent's key");
    }
    return getAddress(recovered);
  }

  private newRow(caller: AgentCaller, input: SubmitInput, signer: Address, payloadHash: string): RequestRow {
    const req = input.request;
    const now = this.deps.nowSec();
    return {
      id: `req_${randomUUID()}`,
      owner: caller.owner,
      operation: OPERATION,
      idempotency_key: input.idempotencyKey,
      payload_hash: payloadHash,
      plan_id: req.planId.toString(),
      request_id: req.requestId.toLowerCase(),
      amount: req.amount.toString(),
      purpose: input.purpose,
      market_mode: input.marketData,
      agent_signer: signer,
      agent_id: caller.agentId,
      version: req.version,
      period: req.period.toString(),
      signed_request: JSON.stringify(spendRequestToWire(req)),
      signature: input.signature,
      status: "received",
      blocked_by: null,
      reason: null,
      message: null,
      requested: null,
      available: null,
      observation: null,
      tx_hash: null,
      tx_status: null,
      block_number: null,
      revert_reason: null,
      created_at: now,
      updated_at: now,
    };
  }

  /** Every plan shares one relayer account, so broadcasts run one at a time: two sends never pick the same nonce. */
  private exclusiveSend<T>(send: () => Promise<T>): Promise<T> {
    const next = this.sending.then(send, send);
    this.sending = next.catch(() => undefined);
    return next;
  }

  private serialize<T>(planId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(planId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.queues.set(planId, settled);
    void settled.then(() => {
      if (this.queues.get(planId) === settled) this.queues.delete(planId);
    });
    return next;
  }

  private async process(row: RequestRow, caller: AgentCaller, input: SubmitInput): Promise<void> {
    const { store } = this.deps;
    let decision: Decision;
    try {
      decision = await this.decide(row, caller, input);
    } catch (err) {
      decision = { status: "pending_reconciliation", reason: "processing_error", message: PROCESSING_ERROR_TEXT };
    }
    const now = this.deps.nowSec();
    store.transaction(() => {
      store.updateRequest(row.id, { ...decision, updated_at: now });
      if (decision.status !== "skipped") return;
      enqueueEvent(store, {
        owner: caller.owner,
        type: "plan.skipped",
        resource: { kind: "request", id: row.id },
        data: { planId: row.plan_id, amount: row.amount, reason: decision.reason ?? null },
        dedupeKey: `plan.skipped:${row.id}`,
        now,
      });
    });
  }

  private async decide(row: RequestRow, caller: AgentCaller, input: SubmitInput): Promise<Decision> {
    const { chain } = this.deps;
    const req = input.request;
    const snap = await chain.readPlan(req.planId);
    if (!snap || !same(snap.plan.owner, caller.owner)) return refuse("plan_not_found", "No plan with this ID exists for this owner.");

    const refusal = policyRefusal(snap, req, row.agent_signer) ?? (await this.chainRefusal(snap, req));
    if (refusal) return refusal;

    const market = await this.observe(row, snap, input);
    if ("decision" in market) return market.decision;

    const args = { request: req, agentSignature: input.signature, observation: market.signed.observation, observationSignature: market.signed.signature };
    const observation = market.observation;
    const simulation = await chain.simulateExecute(args);
    if (!simulation.ok) {
      const message = `The contract would revert: ${simulation.error} ${simulation.detail}`.trim();
      return { status: "refused", blocked_by: "simulation", reason: simulation.error, message, observation };
    }
    return this.relay(row, args, observation);
  }

  private async chainRefusal(snap: PlanSnapshot, req: SpendRequest): Promise<Decision | undefined> {
    if (await this.deps.chain.isRequestUsed(req.planId, req.requestId)) {
      return refuse("request_already_used", "This request ID has already settled on chain.");
    }
    if (req.amount > snap.remaining) {
      return refuse("cap_exceeded", `${formatUsdc(req.amount)} requested · ${formatUsdc(snap.remaining)} available`, {
        requested: req.amount.toString(),
        available: snap.remaining.toString(),
      });
    }
    if (snap.walletBalance < req.amount) {
      return refuse("insufficient_funds", `Wallet holds ${formatUsdc(snap.walletBalance)} test USDC.`, {
        requested: req.amount.toString(),
        available: snap.walletBalance.toString(),
      });
    }
    return undefined;
  }

  private async observe(
    row: RequestRow,
    snap: PlanSnapshot,
    input: SubmitInput,
  ): Promise<{ decision: Decision } | { observation: string | null; signed: SignedObservation }> {
    const { chain, market, store } = this.deps;
    const req = input.request;
    const binding: ObservationBinding = {
      plansContract: chain.plansAddress,
      chainId: chain.chainId,
      planId: req.planId,
      requestId: req.requestId,
      version: req.version,
      asset: snap.plan.stock,
      feed: PINNED_STOCK.feed,
    };
    const quote = await market.observe(binding, input.marketData);
    const view = observationView(quote);
    const observation = view ? JSON.stringify(view) : null;
    store.updateRequest(row.id, { observation, updated_at: this.deps.nowSec() });
    if (quote.kind === "unavailable") {
      return { decision: { status: "skipped", blocked_by: "market_data", reason: quote.reason, message: "No usable reference data; nothing was debited.", observation } };
    }
    const signed = quote.record.signed;
    if (!signed) {
      const reasons = view?.reasons ?? [];
      const reason = reasons.join(",") || quote.record.refusal || "not_signed";
      return { decision: { status: "skipped", blocked_by: "market_data", reason, message: skipMessage(reasons), observation } };
    }
    return { observation, signed };
  }

  private async relay(row: RequestRow, args: Parameters<PlansChain["sendExecute"]>[0], observation: string | null): Promise<Decision> {
    const { chain, store } = this.deps;
    let hash: Hex;
    try {
      hash = await this.exclusiveSend(() => chain.sendExecute(args));
    } catch {
      return { status: "pending_reconciliation", reason: "broadcast_error", message: BROADCAST_ERROR_TEXT, observation };
    }
    store.updateRequest(row.id, { status: "submitted", tx_hash: hash, tx_status: "submitted", observation, updated_at: this.deps.nowSec() });

    const outcome = await chain.waitForReceipt(hash, this.deps.receiptTimeoutMs);
    if (!outcome) {
      return { status: "pending_reconciliation", reason: "receipt_timeout", message: "Broadcast; waiting for the chain.", tx_hash: hash, tx_status: "submitted", observation };
    }
    const block_number = outcome.blockNumber.toString();
    if (outcome.status === "reverted") {
      return { status: "reverted", blocked_by: "chain", reason: "transaction_reverted", tx_hash: hash, tx_status: "reverted", block_number, observation };
    }
    return { status: "confirmed", tx_hash: hash, tx_status: "confirmed", block_number, observation };
  }
}

function validateInput(input: SubmitInput): void {
  const req = input.request;
  try {
    assertIdempotencyKey(input.idempotencyKey);
  } catch (err) {
    // A local format check (no RPC involved), so its own text is safe and useful to the caller.
    throw new RequestError(400, "invalid_idempotency_key", err instanceof Error ? err.message.slice(0, MAX_MESSAGE_LENGTH) : "invalid idempotency key");
  }
  if (req.requestId.toLowerCase() !== requestIdFor(req.planId, input.idempotencyKey).toLowerCase()) {
    throw new RequestError(400, "request_id_mismatch", "requestId must equal requestIdFor(planId, idempotencyKey)");
  }
  if (req.amount <= 0n) throw new RequestError(400, "invalid_amount", "amount must be positive");
  if (input.purpose !== null && input.purpose.length > MAX_PURPOSE_LENGTH) {
    throw new RequestError(400, "invalid_purpose", `purpose is limited to ${MAX_PURPOSE_LENGTH} characters`);
  }
}

/**
 * Idempotency keys are unique per owner, so another agent of the same owner can hit one. Only the agent that
 * made the request gets it back; anyone else gets the same conflict as for different input, which reveals nothing.
 */
function replay(existing: RequestRow, caller: AgentCaller, payloadHash: string): RequestRow {
  if (existing.agent_id !== caller.agentId || existing.payload_hash !== payloadHash) {
    throw new RequestError(409, "idempotency_conflict", "this idempotency key was already used with different input");
  }
  return existing;
}

function policyRefusal(snap: PlanSnapshot, req: SpendRequest, signer: string): Decision | undefined {
  const p = snap.plan;
  const now = snap.blockTimestamp;
  if (p.revoked) return refuse("plan_revoked", "The owner revoked this plan.");
  if (req.version !== p.version) {
    return refuse("stale_version", `Signed for plan version ${req.version}; the plan is at version ${p.version} after an agent change.`);
  }
  if (!same(signer, p.signer)) return refuse("not_current_agent", "This agent is not the plan's current agent.");
  if (now > req.expiry) return refuse("request_expired", "The signed request has expired.");
  if (now < p.anchor) return refuse("before_plan_start", "The plan has not started yet.");
  if (now >= p.expiry) return refuse("plan_expired", "The plan has expired.");
  if (req.period !== snap.period) {
    return refuse("wrong_period", `Signed for period ${req.period}; the current period is ${snap.period}. Unspent allowance does not carry over.`);
  }
  if (!same(req.stock, p.stock)) return refuse("wrong_stock", "The request names a different stock from the plan.");
  if (!same(req.recipient, p.payee)) return refuse("wrong_recipient", "The request names a different recipient from the plan.");
  return undefined;
}

const SKIP_TEXT: Readonly<Record<string, string>> = {
  closed_session: "the New York market session is closed",
  stale: "the reference price is older than the freshness limit",
  paused: "the price feed is paused",
  future_dated: "the source timestamp is in the future",
  missing_timestamp: "the source timestamp is missing",
  non_positive_price: "the reference price is not positive",
  incomplete_round: "the feed round is incomplete",
  chain_time_skew: "the Base Mainnet node is out of sync",
  fixture: "playback fixtures are never signed",
  no_signer: "no observation signer is configured",
};

function skipMessage(reasons: readonly string[]): string {
  const text = reasons.map((r) => SKIP_TEXT[r] ?? r).join("; ");
  return `Skipped: ${text || "the observation was not signed"}. Nothing was debited.`;
}

/** Hash of what the caller asked for; the same key with different input is a conflict, not a replay. */
function hashPayload(input: SubmitInput): string {
  const req = input.request;
  const canonical = JSON.stringify({
    op: OPERATION,
    planId: req.planId.toString(),
    amount: req.amount.toString(),
    stock: req.stock.toLowerCase(),
    recipient: req.recipient.toLowerCase(),
    purpose: input.purpose,
    marketData: input.marketData,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
