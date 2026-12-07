import { PINNED_STOCK } from "@agent-bank/market-data";
import type { LogSource, PlansLog } from "./chain/ports.js";
import type { ChainEventRow, Store } from "./db/store.js";
import { enqueueEvent } from "./outbox.js";
import { PAPER_DECIMALS } from "./views.js";

export interface IndexerDeps {
  readonly store: Store;
  readonly source: LogSource;
  /** First block to scan when no cursor is stored (the deployment block). */
  readonly startBlock: number;
  /** A log counts once it has this many blocks on top, including its own. */
  readonly confirmations: number;
  /** How far back stored block hashes are re-checked against the node. */
  readonly reorgWindow: number;
  readonly nowSec: () => number;
  readonly token: { readonly symbol: string; readonly decimals: number };
  /** Blocks re-read behind the cursor on every tick; duplicates are ignored. */
  readonly overlap?: number;
  /** Largest block range asked of the node in one getLogs call. */
  readonly maxRange?: number;
}

export interface TickResult {
  readonly head: number;
  readonly fromBlock: number;
  readonly toBlock: number;
  readonly inserted: number;
  readonly confirmed: number;
  readonly superseded: number;
}

const DEFAULT_OVERLAP = 6;
const DEFAULT_MAX_RANGE = 2_000;
/** TSLAc NAV feed decimals; the Spent event carries the raw answer. */
const PRICE_DECIMALS = 8;

const json = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
const lower = (value: unknown): string => String(value).toLowerCase();

/**
 * Projects StockAllowancePlans logs into receipts, paper fills, balanced postings and webhook events.
 * Logs are keyed by (chain, block hash, log index), so re-reading a range is harmless. A stored log whose block
 * hash no longer matches the node is superseded, not deleted, and the correction is recorded for audit.
 * Nothing is projected until the log has the configured confirmation depth.
 */
export class Indexer {
  constructor(private readonly deps: IndexerDeps) {}

  async tick(): Promise<TickResult> {
    const { store, source } = this.deps;
    const head = Number(await source.getBlockNumber());
    const superseded = await this.checkReorgs(head);

    const cursor = store.getCursor(source.chainId) ?? this.deps.startBlock;
    const maxRange = this.deps.maxRange ?? DEFAULT_MAX_RANGE;
    const fromBlock = Math.max(this.deps.startBlock, cursor - (this.deps.overlap ?? DEFAULT_OVERLAP));
    // Re-read the whole overlap even when one range is smaller than it (a reorg can put a log in a block scanned
    // while empty, which checkReorgs never re-checks), and reach at least the cursor so every tick moves forward.
    const toBlock = Math.min(head, Math.max(fromBlock + maxRange - 1, cursor));
    let inserted = 0;
    if (fromBlock <= toBlock) {
      const logs = await this.readLogs(fromBlock, toBlock, maxRange);
      store.transaction(() => {
        for (const log of logs) if (this.insert(log)) inserted++;
        store.setCursor(source.chainId, Math.max(cursor, toBlock + 1), this.deps.nowSec());
      });
    }
    const confirmed = this.confirmUpTo(head - this.deps.confirmations + 1);
    return { head, fromBlock, toBlock, inserted, confirmed, superseded };
  }

  /** Read [fromBlock, toBlock] in getLogs calls of at most maxRange blocks each. */
  private async readLogs(fromBlock: number, toBlock: number, maxRange: number): Promise<PlansLog[]> {
    const logs: PlansLog[] = [];
    for (let start = fromBlock; start <= toBlock; start += maxRange) {
      const end = Math.min(toBlock, start + maxRange - 1);
      logs.push(...(await this.deps.source.getLogs(BigInt(start), BigInt(end))));
    }
    return logs;
  }

  /**
   * Tick range after range until the head is read, at most maxTicks times, so a bank far behind (a fresh database,
   * or a node that caps each getLogs span) catches up in one run instead of one range per poll. Returns the ticks run.
   */
  async catchUp(maxTicks: number, shouldStop: () => boolean = () => false): Promise<number> {
    let ticks = 0;
    while (ticks < maxTicks && !shouldStop()) {
      const r = await this.tick();
      ticks++;
      if (r.toBlock >= r.head) break;
    }
    return ticks;
  }

  /** Supersede stored logs whose block the node no longer has under the same hash; rewind the cursor. */
  private async checkReorgs(head: number): Promise<number> {
    const { store, source } = this.deps;
    const recent = store.listLiveEventsFrom(source.chainId, Math.max(0, head - this.deps.reorgWindow));
    const byBlock = new Map<number, ChainEventRow[]>();
    for (const e of recent) byBlock.set(e.block_number, [...(byBlock.get(e.block_number) ?? []), e]);

    let count = 0;
    let rewindTo: number | undefined;
    for (const [blockNumber, events] of byBlock) {
      // A node behind our stored block, or one that cannot find it, proves nothing: a load-balanced RPC answers
      // from different backends. Only a block the node has, under a different hash, is a reorg.
      if (blockNumber > head) continue;
      const canonical = await source.getBlockHash(BigInt(blockNumber));
      if (canonical === undefined) continue;
      const stale = events.filter((e) => lower(e.block_hash) !== lower(canonical));
      if (stale.length === 0) continue;
      rewindTo = Math.min(rewindTo ?? blockNumber, blockNumber);
      store.transaction(() => {
        for (const e of stale) this.supersede(e, canonical);
      });
      count += stale.length;
    }
    if (rewindTo !== undefined) {
      const cursor = store.getCursor(source.chainId) ?? this.deps.startBlock;
      store.setCursor(source.chainId, Math.min(cursor, rewindTo), this.deps.nowSec());
    }
    return count;
  }

  private supersede(e: ChainEventRow, canonicalHash: string): void {
    const { store } = this.deps;
    const now = this.deps.nowSec();
    store.supersedeEvent(e.event_key);
    store.insertCorrection("reorg", e.event_key, { name: e.name, planId: e.plan_id, blockNumber: e.block_number, storedHash: e.block_hash, canonicalHash, wasConfirmed: e.confirmed === 1 }, now);
    if (e.name !== "Spent") return;
    const requestId = (JSON.parse(e.args) as { requestId?: string }).requestId;
    const owner = e.owner ?? store.planOwner(e.plan_id);
    const request = requestId && owner ? store.findRequestByChainId(owner, e.plan_id, requestId.toLowerCase()) : undefined;
    if (request?.status === "confirmed") {
      // The debit left the canonical chain; the reconciler re-checks requestUsed and the receipt.
      store.updateRequest(request.id, { status: "pending_reconciliation", reason: "reorg", updated_at: now });
    }
  }

  private insert(log: PlansLog): boolean {
    const { store, source } = this.deps;
    const planId = String(log.args.planId);
    const owner = log.name === "PlanCreated" ? String(log.args.owner) : (store.planOwner(planId) ?? null);
    const eventKey = `${source.chainId}:${log.blockHash.toLowerCase()}:${log.logIndex}`;
    // The same block hash is canonical again (a reorg that reverted): bring the event and its projection back.
    if (store.reviveEvent(eventKey)) {
      store.insertCorrection("restored", eventKey, { name: log.name, planId, blockNumber: Number(log.blockNumber), blockHash: log.blockHash }, this.deps.nowSec());
      return true;
    }
    return store.insertChainEvent({
      event_key: eventKey,
      chain_id: source.chainId,
      tx_hash: log.txHash,
      log_index: log.logIndex,
      block_number: Number(log.blockNumber),
      block_hash: log.blockHash,
      name: log.name,
      plan_id: planId,
      owner,
      args: json(log.args),
      indexed_at: this.deps.nowSec(),
    });
  }

  private confirmUpTo(safeBlock: number): number {
    const { store, source } = this.deps;
    if (safeBlock < 0) return 0;
    const due = store.listUnconfirmedUpTo(source.chainId, safeBlock);
    for (const e of due) {
      store.transaction(() => {
        store.setEventConfirmed(e.event_key);
        if (e.name === "Spent") this.projectSpent(e);
        else this.projectMandate(e);
      });
    }
    return due.length;
  }

  /** One confirmed debit: simulated stock purchase, balanced postings, request outcome, payment.settled. */
  private projectSpent(e: ChainEventRow): void {
    const { store } = this.deps;
    const now = this.deps.nowSec();
    const a = JSON.parse(e.args) as Record<string, string>;
    const amount = BigInt(a.amount ?? "0");
    const price = BigInt(a.price ?? "0");
    const requestId = lower(a.requestId);
    const owner = e.owner ?? store.planOwner(e.plan_id) ?? null;

    const quantity = price > 0n ? paperQuantity(amount, price, this.deps.token.decimals) : 0n;
    store.insertPaperFill({
      event_key: e.event_key,
      plan_id: e.plan_id,
      request_id: requestId,
      symbol: PINNED_STOCK.symbol,
      quantity: quantity.toString(),
      decimals: PAPER_DECIMALS,
      price: price.toString(),
      price_decimals: PRICE_DECIMALS,
      spend: amount.toString(),
      created_at: now,
    });
    const usdc = this.deps.token.symbol;
    const paper = `paper:${PINNED_STOCK.symbol}`;
    store.insertPostings(
      e.event_key,
      [
        { account: `wallet:${lower(owner)}`, asset: usdc, amount: -amount },
        { account: `payee:${lower(a.recipient)}`, asset: usdc, amount },
        { account: `paper:plan:${e.plan_id}`, asset: paper, amount: quantity },
        { account: "paper:market", asset: paper, amount: -quantity },
      ],
      now,
    );

    const request = owner ? store.findRequestByChainId(owner, e.plan_id, requestId) : undefined;
    if (request && request.status !== "confirmed") {
      store.updateRequest(request.id, { status: "confirmed", tx_hash: e.tx_hash, tx_status: "confirmed", block_number: String(e.block_number), updated_at: now });
    }
    if (!owner) return;
    enqueueEvent(store, {
      owner,
      type: "payment.settled",
      resource: request ? { kind: "request", id: request.id } : { kind: "plan", id: e.plan_id },
      data: { planId: e.plan_id, requestId, amount: amount.toString(), recipient: a.recipient, txHash: e.tx_hash, blockNumber: String(e.block_number) },
      dedupeKey: `payment.settled:${e.plan_id}:${requestId}`,
      now,
    });
  }

  private projectMandate(e: ChainEventRow): void {
    const { store } = this.deps;
    const now = this.deps.nowSec();
    const a = JSON.parse(e.args) as Record<string, string>;
    if (e.name === "AgentReplaced") store.confirmOwnerActions(e.plan_id, "handover", a.newSigner ?? null, now);
    if (e.name === "PlanRevoked") store.confirmOwnerActions(e.plan_id, "revoke", null, now);
    const owner = e.owner ?? store.planOwner(e.plan_id);
    if (!owner) return;
    const version = e.name === "PlanCreated" ? "1" : String(a.version);
    enqueueEvent(store, {
      owner,
      type: "mandate.changed",
      resource: { kind: "plan", id: e.plan_id },
      data: { planId: e.plan_id, change: e.name, version: Number(version), signer: a.signer ?? a.newSigner ?? null, txHash: e.tx_hash },
      dedupeKey: `mandate.changed:${e.plan_id}:${e.name}:${version}`,
      now,
    });
  }
}

/**
 * Simulated quantity = spend / per-token NAV, rounded down. Same formula as market-data's paperFill (D04): the
 * NAV already includes the stock multiplier, so it is not applied again.
 */
export function paperQuantity(spend: bigint, price: bigint, spendDecimals: number): bigint {
  return (spend * 10n ** BigInt(PRICE_DECIMALS) * 10n ** BigInt(PAPER_DECIMALS)) / (price * 10n ** BigInt(spendDecimals));
}
