import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";

export interface AgentRow {
  id: string;
  owner: string;
  handle: string;
  display_name: string;
  photo_url: string | null;
  signer: string;
  created_at: number;
}

export interface ApiKeyRow {
  id: string;
  token_hash: string;
  kind: "owner" | "agent";
  owner: string;
  agent_id: string | null;
  label: string;
  created_at: number;
  revoked_at: number | null;
}

export interface RequestRow {
  id: string;
  owner: string;
  operation: string;
  idempotency_key: string;
  payload_hash: string;
  plan_id: string;
  request_id: string;
  amount: string;
  purpose: string | null;
  market_mode: string;
  agent_signer: string;
  agent_id: string | null;
  version: number;
  period: string;
  signed_request: string;
  signature: string;
  status: string;
  blocked_by: string | null;
  reason: string | null;
  message: string | null;
  requested: string | null;
  available: string | null;
  observation: string | null;
  tx_hash: string | null;
  tx_status: string | null;
  block_number: string | null;
  revert_reason: string | null;
  created_at: number;
  updated_at: number;
}

export interface ChainEventRow {
  event_key: string;
  chain_id: number;
  tx_hash: string;
  log_index: number;
  block_number: number;
  block_hash: string;
  name: string;
  plan_id: string;
  owner: string | null;
  args: string;
  confirmed: number;
  superseded: number;
  indexed_at: number;
}

export interface PaperFillRow {
  event_key: string;
  plan_id: string;
  request_id: string;
  symbol: string;
  quantity: string;
  decimals: number;
  price: string;
  price_decimals: number;
  spend: string;
  superseded: number;
  created_at: number;
}

export interface OwnerActionRow {
  id: string;
  owner: string;
  plan_id: string;
  kind: "handover" | "revoke";
  new_signer: string | null;
  expected_version: number;
  status: string;
  tx_hash: string | null;
  created_at: number;
  expires_at: number;
  updated_at: number;
}

export interface WebhookEndpointRow {
  id: string;
  owner: string;
  url: string;
  kid: string;
  secret: string;
  previous_kid: string | null;
  previous_secret: string | null;
  active: number;
  created_at: number;
}

export interface OutboxRow {
  event_id: string;
  owner: string;
  sequence: number;
  type: string;
  dedupe_key: string;
  body: string;
  created_at: number;
}

export interface DueDelivery {
  event_id: string;
  endpoint_id: string;
  attempts: number;
  url: string;
  kid: string;
  secret: string;
  body: string;
}

type Params = Record<string, SQLInputValue>;

/** True when SQLite rejected a write because a UNIQUE or PRIMARY KEY constraint already holds the value. */
export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed|PRIMARY KEY/.test(err.message);
}

/**
 * Thin repository over node:sqlite. Every method is synchronous; wrap multi-step writes in transaction() so
 * receipt projection, ledger postings and outbox rows commit together.
 */
export class Store {
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA_SQL);
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  }

  /**
   * Tie this database to one plans contract. Plan IDs restart at 1 on a redeploy, so rows indexed for an old
   * contract would be read as plans of the new one; a mismatch stops the bank instead.
   */
  bindDeployment(chainId: number, plansContract: string): void {
    const deployment = `${chainId}:${plansContract.toLowerCase()}`;
    const recorded = this.one<{ value: string }>("SELECT value FROM meta WHERE key = 'deployment'", {})?.value;
    if (recorded === undefined && this.one("SELECT 1 AS found FROM chain_events LIMIT 1", {}) !== undefined) {
      // Events from before the binding existed could belong to any contract; never adopt them silently.
      throw new Error(`This database holds indexed events but no recorded deployment; point BANK_DB_PATH at a new file for ${deployment}.`);
    }
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('deployment', ?)").run(deployment);
    const bound = this.one<{ value: string }>("SELECT value FROM meta WHERE key = 'deployment'", {})?.value;
    if (bound !== deployment) {
      throw new Error(`This database was indexed for a different deployment (${bound}); point BANK_DB_PATH at a new file for ${deployment}.`);
    }
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    } finally {
      this.depth = 0;
    }
  }

  private all<T>(sql: string, params: Params = {}): T[] {
    return this.db.prepare(sql).all(params) as unknown as T[];
  }

  private one<T>(sql: string, params: Params = {}): T | undefined {
    return this.db.prepare(sql).get(params) as unknown as T | undefined;
  }

  private run(sql: string, params: Params = {}): number {
    return Number(this.db.prepare(sql).run(params).changes);
  }

  // ---------------------------------------------------------------- agents and keys

  insertAgent(row: AgentRow): void {
    this.run(
      `INSERT INTO agents (id, owner, handle, display_name, photo_url, signer, created_at)
       VALUES (:id, :owner, :handle, :display_name, :photo_url, :signer, :created_at)`,
      { ...row },
    );
  }

  findAgentByHandle(handle: string): AgentRow | undefined {
    return this.one("SELECT * FROM agents WHERE handle = :handle", { handle });
  }

  findAgentById(id: string): AgentRow | undefined {
    return this.one("SELECT * FROM agents WHERE id = :id", { id });
  }

  findAgentBySigner(owner: string, signer: string): AgentRow | undefined {
    return this.one("SELECT * FROM agents WHERE owner = :owner AND lower(signer) = lower(:signer) ORDER BY created_at LIMIT 1", {
      owner,
      signer,
    });
  }

  listAgents(owner: string): AgentRow[] {
    return this.all("SELECT * FROM agents WHERE owner = :owner ORDER BY created_at", { owner });
  }

  insertApiKey(row: ApiKeyRow): void {
    this.run(
      `INSERT INTO api_keys (id, token_hash, kind, owner, agent_id, label, created_at, revoked_at)
       VALUES (:id, :token_hash, :kind, :owner, :agent_id, :label, :created_at, :revoked_at)`,
      { ...row },
    );
  }

  findApiKey(tokenHash: string): ApiKeyRow | undefined {
    return this.one("SELECT * FROM api_keys WHERE token_hash = :tokenHash AND revoked_at IS NULL", { tokenHash });
  }

  insertChallenge(row: { nonce: string; account: string; eoa: string; message: string; expires_at: number }): void {
    this.run(
      `INSERT INTO login_challenges (nonce, account, eoa, message, expires_at) VALUES (:nonce, :account, :eoa, :message, :expires_at)`,
      row,
    );
  }

  /** Marks the challenge used and returns it, or undefined if it is unknown, expired or already used. */
  consumeChallenge(nonce: string, now: number): { account: string; eoa: string; message: string } | undefined {
    return this.transaction(() => {
      const row = this.one<{ account: string; eoa: string; message: string }>(
        "SELECT account, eoa, message FROM login_challenges WHERE nonce = :nonce AND used_at IS NULL AND expires_at >= :now",
        { nonce, now },
      );
      if (row) this.run("UPDATE login_challenges SET used_at = :now WHERE nonce = :nonce", { nonce, now });
      return row;
    });
  }

  insertSession(row: { token_hash: string; owner: string; eoa: string; created_at: number; expires_at: number }): void {
    this.run(
      "INSERT INTO sessions (token_hash, owner, eoa, created_at, expires_at) VALUES (:token_hash, :owner, :eoa, :created_at, :expires_at)",
      row,
    );
  }

  findSession(tokenHash: string, now: number): { owner: string; eoa: string } | undefined {
    return this.one("SELECT owner, eoa FROM sessions WHERE token_hash = :tokenHash AND expires_at >= :now", { tokenHash, now });
  }

  // ---------------------------------------------------------------- requests

  insertRequest(row: RequestRow): void {
    const cols = Object.keys(row);
    this.run(`INSERT INTO requests (${cols.join(", ")}) VALUES (${cols.map((c) => `:${c}`).join(", ")})`, { ...row });
  }

  updateRequest(id: string, patch: Partial<Omit<RequestRow, "id">>): void {
    const cols = Object.keys(patch);
    if (cols.length === 0) return;
    this.run(`UPDATE requests SET ${cols.map((c) => `${c} = :${c}`).join(", ")} WHERE id = :id`, {
      ...(patch as Params),
      id,
    });
  }

  findRequestById(id: string): RequestRow | undefined {
    return this.one("SELECT * FROM requests WHERE id = :id", { id });
  }

  findRequestByKey(owner: string, operation: string, key: string): RequestRow | undefined {
    return this.one("SELECT * FROM requests WHERE owner = :owner AND operation = :operation AND idempotency_key = :key", {
      owner,
      operation,
      key,
    });
  }

  /**
   * The owner's request behind an on-chain request ID. Scoped by owner: the ID is hash(planId, idempotencyKey),
   * so another owner's agent can file a (refused) request with the same plan and key.
   */
  findRequestByChainId(owner: string, planId: string, requestId: string): RequestRow | undefined {
    return this.one("SELECT * FROM requests WHERE lower(owner) = lower(:owner) AND plan_id = :planId AND request_id = :requestId", {
      owner,
      planId,
      requestId,
    });
  }

  listRequests(filter: { owner: string; planId?: string }): RequestRow[] {
    if (filter.planId !== undefined) {
      return this.all("SELECT * FROM requests WHERE owner = :owner AND plan_id = :planId ORDER BY created_at DESC", {
        owner: filter.owner,
        planId: filter.planId,
      });
    }
    return this.all("SELECT * FROM requests WHERE owner = :owner ORDER BY created_at DESC", { owner: filter.owner });
  }

  listUnsettledRequests(): RequestRow[] {
    return this.all("SELECT * FROM requests WHERE status IN ('submitted', 'pending_reconciliation') ORDER BY created_at");
  }

  // ---------------------------------------------------------------- chain events

  /** Inserts a log; returns false if the same (block hash, log index) is already stored. */
  insertChainEvent(row: Omit<ChainEventRow, "confirmed" | "superseded">): boolean {
    return (
      this.run(
        `INSERT OR IGNORE INTO chain_events
           (event_key, chain_id, tx_hash, log_index, block_number, block_hash, name, plan_id, owner, args, indexed_at)
         VALUES (:event_key, :chain_id, :tx_hash, :log_index, :block_number, :block_hash, :name, :plan_id, :owner, :args, :indexed_at)`,
        { ...row },
      ) > 0
    );
  }

  findChainEvent(eventKey: string): ChainEventRow | undefined {
    return this.one("SELECT * FROM chain_events WHERE event_key = :eventKey", { eventKey });
  }

  listLiveEventsFrom(chainId: number, fromBlock: number): ChainEventRow[] {
    return this.all(
      "SELECT * FROM chain_events WHERE chain_id = :chainId AND superseded = 0 AND block_number >= :fromBlock ORDER BY block_number, log_index",
      { chainId, fromBlock },
    );
  }

  listUnconfirmedUpTo(chainId: number, safeBlock: number): ChainEventRow[] {
    return this.all(
      `SELECT * FROM chain_events WHERE chain_id = :chainId AND superseded = 0 AND confirmed = 0 AND block_number <= :safeBlock
       ORDER BY block_number, log_index`,
      { chainId, safeBlock },
    );
  }

  setEventConfirmed(eventKey: string): void {
    this.run("UPDATE chain_events SET confirmed = 1 WHERE event_key = :eventKey", { eventKey });
  }

  /** Un-supersedes an event read again under the same block hash, with its paper fill and postings; true if it was superseded. */
  reviveEvent(eventKey: string): boolean {
    const revived = this.run("UPDATE chain_events SET superseded = 0 WHERE event_key = :eventKey AND superseded = 1", { eventKey }) > 0;
    if (revived) {
      this.run("UPDATE paper_fills SET superseded = 0 WHERE event_key = :eventKey", { eventKey });
      this.run("UPDATE postings SET superseded = 0 WHERE movement_key = :eventKey", { eventKey });
    }
    return revived;
  }

  supersedeEvent(eventKey: string): void {
    this.run("UPDATE chain_events SET superseded = 1 WHERE event_key = :eventKey", { eventKey });
    this.run("UPDATE paper_fills SET superseded = 1 WHERE event_key = :eventKey", { eventKey });
    this.run("UPDATE postings SET superseded = 1 WHERE movement_key = :eventKey", { eventKey });
  }

  listEvents(filter: { planIds: readonly string[]; names: readonly string[] }): ChainEventRow[] {
    if (filter.planIds.length === 0) return [];
    const plans = filter.planIds.map((_, i) => `:p${i}`);
    const names = filter.names.map((_, i) => `:n${i}`);
    const params: Params = {};
    filter.planIds.forEach((p, i) => (params[`p${i}`] = p));
    filter.names.forEach((n, i) => (params[`n${i}`] = n));
    return this.all(
      `SELECT * FROM chain_events WHERE plan_id IN (${plans.join(", ")}) AND name IN (${names.join(", ")})
       ORDER BY block_number DESC, log_index DESC`,
      params,
    );
  }

  /** Plan IDs created by an owner, from canonical PlanCreated logs. */
  listOwnerPlanIds(owner: string): string[] {
    return this.all<{ plan_id: string }>(
      "SELECT DISTINCT plan_id FROM chain_events WHERE name = 'PlanCreated' AND superseded = 0 AND lower(owner) = lower(:owner) ORDER BY CAST(plan_id AS INTEGER)",
      { owner },
    ).map((r) => r.plan_id);
  }

  planOwner(planId: string): string | undefined {
    return this.one<{ owner: string }>(
      "SELECT owner FROM chain_events WHERE name = 'PlanCreated' AND superseded = 0 AND plan_id = :planId LIMIT 1",
      { planId },
    )?.owner;
  }

  insertPaperFill(row: Omit<PaperFillRow, "superseded">): void {
    this.run(
      `INSERT OR IGNORE INTO paper_fills
         (event_key, plan_id, request_id, symbol, quantity, decimals, price, price_decimals, spend, created_at)
       VALUES (:event_key, :plan_id, :request_id, :symbol, :quantity, :decimals, :price, :price_decimals, :spend, :created_at)`,
      { ...row },
    );
  }

  findPaperFill(eventKey: string): PaperFillRow | undefined {
    return this.one("SELECT * FROM paper_fills WHERE event_key = :eventKey AND superseded = 0", { eventKey });
  }

  insertPostings(movementKey: string, legs: readonly { account: string; asset: string; amount: bigint }[], now: number): void {
    const total = legs.reduce((sum, l) => sum + l.amount, 0n);
    if (total !== 0n) throw new Error(`postings for ${movementKey} do not balance`);
    for (const leg of legs) {
      this.run(
        "INSERT INTO postings (movement_key, account, asset, amount, created_at) VALUES (:m, :account, :asset, :amount, :now)",
        { m: movementKey, account: leg.account, asset: leg.asset, amount: leg.amount.toString(), now },
      );
    }
  }

  listPostings(movementKey: string): { account: string; asset: string; amount: string; superseded: number }[] {
    return this.all("SELECT account, asset, amount, superseded FROM postings WHERE movement_key = :m ORDER BY id", { m: movementKey });
  }

  insertCorrection(kind: string, ref: string, detail: unknown, now: number): void {
    this.run("INSERT INTO corrections (kind, ref, detail, created_at) VALUES (:kind, :ref, :detail, :now)", {
      kind,
      ref,
      detail: JSON.stringify(detail),
      now,
    });
  }

  listCorrections(): { kind: string; ref: string; detail: string; created_at: number }[] {
    return this.all("SELECT kind, ref, detail, created_at FROM corrections ORDER BY id");
  }

  getCursor(chainId: number): number | undefined {
    return this.one<{ next_block: number }>("SELECT next_block FROM indexer_state WHERE chain_id = :chainId", { chainId })?.next_block;
  }

  setCursor(chainId: number, nextBlock: number, now: number): void {
    this.run(
      `INSERT INTO indexer_state (chain_id, next_block, updated_at) VALUES (:chainId, :nextBlock, :now)
       ON CONFLICT (chain_id) DO UPDATE SET next_block = :nextBlock, updated_at = :now`,
      { chainId, nextBlock, now },
    );
  }

  // ---------------------------------------------------------------- owner actions

  insertOwnerAction(row: OwnerActionRow): void {
    const cols = Object.keys(row);
    this.run(`INSERT INTO owner_actions (${cols.join(", ")}) VALUES (${cols.map((c) => `:${c}`).join(", ")})`, { ...row });
  }

  findOwnerAction(id: string): OwnerActionRow | undefined {
    return this.one("SELECT * FROM owner_actions WHERE id = :id", { id });
  }

  updateOwnerAction(id: string, patch: { status: string; tx_hash?: string | null; updated_at: number }): void {
    const cols = Object.keys(patch);
    this.run(`UPDATE owner_actions SET ${cols.map((c) => `${c} = :${c}`).join(", ")} WHERE id = :id`, { ...(patch as Params), id });
  }

  listOpenOwnerActions(planId: string): OwnerActionRow[] {
    return this.all(
      "SELECT * FROM owner_actions WHERE plan_id = :planId AND status IN ('prepared', 'submitted') ORDER BY created_at",
      { planId },
    );
  }

  /** Called when the chain confirms a mandate change: matching open actions become confirmed. */
  confirmOwnerActions(planId: string, kind: "handover" | "revoke", newSigner: string | null, now: number): void {
    this.run(
      `UPDATE owner_actions SET status = 'confirmed', updated_at = :now
       WHERE plan_id = :planId AND kind = :kind AND status IN ('prepared', 'submitted')
         AND (:newSigner IS NULL OR lower(new_signer) = lower(:newSigner))`,
      { planId, kind, newSigner, now },
    );
  }

  // ---------------------------------------------------------------- webhooks and outbox

  insertWebhookEndpoint(row: WebhookEndpointRow): void {
    const cols = Object.keys(row);
    this.run(`INSERT INTO webhook_endpoints (${cols.join(", ")}) VALUES (${cols.map((c) => `:${c}`).join(", ")})`, { ...row });
  }

  findWebhookEndpoint(id: string): WebhookEndpointRow | undefined {
    return this.one("SELECT * FROM webhook_endpoints WHERE id = :id", { id });
  }

  listWebhookEndpoints(owner: string): WebhookEndpointRow[] {
    return this.all("SELECT * FROM webhook_endpoints WHERE owner = :owner AND active = 1 ORDER BY created_at", { owner });
  }

  rotateWebhookSecret(id: string, kid: string, secret: string): void {
    this.run(
      `UPDATE webhook_endpoints SET previous_kid = kid, previous_secret = secret, kid = :kid, secret = :secret WHERE id = :id`,
      { id, kid, secret },
    );
  }

  /**
   * Append an event for an owner and fan it out to that owner's endpoints. Returns undefined when an event with
   * the same dedupe key already exists, so a re-indexed receipt never notifies twice.
   */
  enqueueEvent(input: { eventId: string; owner: string; type: string; dedupeKey: string; build: (sequence: number) => string; now: number }): OutboxRow | undefined {
    return this.transaction(() => {
      if (this.one("SELECT 1 AS x FROM outbox WHERE dedupe_key = :k", { k: input.dedupeKey })) return undefined;
      const next = (this.one<{ s: number | null }>("SELECT MAX(sequence) AS s FROM outbox WHERE owner = :owner", { owner: input.owner })?.s ?? 0) + 1;
      const row: OutboxRow = {
        event_id: input.eventId,
        owner: input.owner,
        sequence: next,
        type: input.type,
        dedupe_key: input.dedupeKey,
        body: input.build(next),
        created_at: input.now,
      };
      this.run(
        `INSERT INTO outbox (event_id, owner, sequence, type, dedupe_key, body, created_at)
         VALUES (:event_id, :owner, :sequence, :type, :dedupe_key, :body, :created_at)`,
        { ...row },
      );
      for (const endpoint of this.listWebhookEndpoints(input.owner)) {
        this.run(
          "INSERT INTO deliveries (event_id, endpoint_id, state, next_attempt_at) VALUES (:e, :p, 'pending', :now)",
          { e: row.event_id, p: endpoint.id, now: input.now },
        );
      }
      return row;
    });
  }

  listOutbox(owner: string): OutboxRow[] {
    return this.all("SELECT * FROM outbox WHERE owner = :owner ORDER BY sequence", { owner });
  }

  dueDeliveries(now: number, limit = 50): DueDelivery[] {
    return this.all(
      `SELECT d.event_id, d.endpoint_id, d.attempts, w.url, w.kid, w.secret, o.body
       FROM deliveries d JOIN webhook_endpoints w ON w.id = d.endpoint_id JOIN outbox o ON o.event_id = d.event_id
       WHERE d.state = 'pending' AND d.next_attempt_at <= :now AND w.active = 1
       ORDER BY o.created_at LIMIT :limit`,
      { now, limit },
    );
  }

  markDelivered(eventId: string, endpointId: string, now: number): void {
    this.run(
      "UPDATE deliveries SET state = 'delivered', attempts = attempts + 1, delivered_at = :now, last_error = NULL WHERE event_id = :e AND endpoint_id = :p",
      { e: eventId, p: endpointId, now },
    );
  }

  markAttemptFailed(eventId: string, endpointId: string, error: string, nextAttemptAt: number | null): void {
    this.run(
      `UPDATE deliveries SET attempts = attempts + 1, last_error = :error,
         state = CASE WHEN :next IS NULL THEN 'failed' ELSE 'pending' END,
         next_attempt_at = COALESCE(:next, next_attempt_at)
       WHERE event_id = :e AND endpoint_id = :p`,
      { e: eventId, p: endpointId, error: error.slice(0, 500), next: nextAttemptAt },
    );
  }

  deliveryState(eventId: string, endpointId: string): { state: string; attempts: number } | undefined {
    return this.one("SELECT state, attempts FROM deliveries WHERE event_id = :e AND endpoint_id = :p", { e: eventId, p: endpointId });
  }
}
