import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_MAINNET_CHAIN_ID, PINNED_STOCK, observeAndSign, type FeedReading } from "@agent-bank/market-data";
import { PERIOD_SECONDS, recoverSpendRequestSigner, requestIdFor, signSpendRequest, type SpendRequest } from "@agent-bank/sdk";
import { getAddress, keccak256, toHex, type Address, type Hex, type LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { ExecuteArgs, LogSource, PlanSnapshot, PlansChain, PlansLog, PlanState, SimulationResult, TxOutcome } from "../src/chain/ports.js";
import type { BankConfig } from "../src/config.js";
import { Store } from "../src/db/store.js";
import { createMarketData, marketPolicy, type MarketData, type MarketMode, type MarketQuote } from "../src/market.js";

export const UNIT = 1_000_000n;
export const PLANS = getAddress("0x00000000000000000000000000000000000a11ce");
/** Thu 10 Dec 2026 15:00 UTC (10:00 in New York). */
export const T0 = 1_796_914_800;

export const keys = {
  ownerEoa: privateKeyToAccount("0x1111111111111111111111111111111111111111111111111111111111111111"),
  agentA: privateKeyToAccount("0x2222222222222222222222222222222222222222222222222222222222222222"),
  agentB: privateKeyToAccount("0x3333333333333333333333333333333333333333333333333333333333333333"),
  observer: privateKeyToAccount("0x4444444444444444444444444444444444444444444444444444444444444444"),
  stranger: privateKeyToAccount("0x5555555555555555555555555555555555555555555555555555555555555555"),
};
export const WALLET = getAddress("0x000000000000000000000000000000000000d0e5");
export const PAYEE = getAddress("0x000000000000000000000000000000000000fee5");

interface FakePlan extends PlanState {
  readonly permissionValid: boolean;
}

interface Block {
  readonly number: number;
  readonly hash: Hex;
  readonly timestamp: number;
}

/**
 * In-memory stand-in for StockAllowancePlans on Base Sepolia: the same refusal rules, versioning, period
 * arithmetic and logs, plus knobs to make broadcast fail, receipts stall, or a reorg rewrite recent blocks.
 */
export class FakeChain implements PlansChain, LogSource {
  readonly chainId = 84532;
  readonly plansAddress = PLANS;
  now = T0;
  failNextSend = false;
  stallReceipts = false;
  /** A load-balanced RPC behind the others: reports a head this many blocks old and cannot see newer blocks. */
  lag = 0;
  /** Blocks the node answers "not found" for, as a node that has pruned or not yet synced them. */
  readonly hiddenBlocks = new Set<number>();
  readonly plans = new Map<bigint, FakePlan>();
  readonly balances = new Map<string, bigint>();
  readonly walletOwners = new Map<string, Set<string>>();
  readonly managerOwners = new Set<string>();
  readonly logs: PlansLog[] = [];
  readonly sent: ExecuteArgs[] = [];
  private readonly blocks: Block[] = [{ number: 0, hash: blockHash(0, 0), timestamp: T0 }];
  private readonly spent = new Map<string, bigint>();
  private readonly used = new Set<string>();
  private readonly receipts = new Map<string, TxOutcome>();
  private fork = 0;

  get head(): number {
    return this.blocks.length - 1;
  }

  mine(count = 1): void {
    for (let i = 0; i < count; i++) {
      const number = this.blocks.length;
      this.blocks.push({ number, hash: blockHash(number, this.fork), timestamp: this.now });
    }
  }

  /** Replace every block from `fromBlock` with a new fork; logs in them are dropped unless `keepLogs`. */
  reorg(fromBlock: number, keepLogs: boolean): void {
    this.fork++;
    for (let n = fromBlock; n < this.blocks.length; n++) {
      const old = this.blocks[n] as Block;
      this.blocks[n] = { ...old, hash: blockHash(n, this.fork) };
    }
    const moved = this.logs.filter((l) => Number(l.blockNumber) >= fromBlock);
    const kept = this.logs.filter((l) => Number(l.blockNumber) < fromBlock);
    this.logs.length = 0;
    this.logs.push(...kept);
    if (keepLogs) this.logs.push(...moved.map((l) => ({ ...l, blockHash: (this.blocks[Number(l.blockNumber)] as Block).hash })));
  }

  createPlan(input: { owner?: Address; signer: Address; cap: bigint; anchor?: number; days?: number; payee?: Address }): bigint {
    const id = BigInt(this.plans.size + 1);
    const owner = input.owner ?? WALLET;
    const anchor = input.anchor ?? this.now;
    const plan: FakePlan = {
      owner,
      signer: input.signer,
      version: 1,
      revoked: false,
      payee: input.payee ?? PAYEE,
      stock: PINNED_STOCK.token,
      weeklyCap: input.cap,
      anchor,
      expiry: anchor + (input.days ?? 28) * 86_400,
      permissionHash: keccak256(toHex(`perm-${id}`)),
      permissionValid: true,
    };
    this.plans.set(id, plan);
    this.emit("PlanCreated", { planId: id, owner, signer: plan.signer, payee: plan.payee, stock: plan.stock, weeklyCap: plan.weeklyCap, anchor: BigInt(anchor), expiry: BigInt(plan.expiry), permissionHash: plan.permissionHash });
    return id;
  }

  replaceAgent(planId: bigint, newSigner: Address): void {
    const p = this.mustPlan(planId);
    const next = { ...p, signer: newSigner, version: p.version + 1 };
    this.plans.set(planId, next);
    this.emit("AgentReplaced", { planId, oldSigner: p.signer, newSigner, version: next.version });
  }

  revoke(planId: bigint): void {
    const p = this.mustPlan(planId);
    this.plans.set(planId, { ...p, revoked: true });
    this.emit("PlanRevoked", { planId, lastSigner: p.signer, version: p.version });
  }

  periodOf(planId: bigint): bigint {
    const p = this.mustPlan(planId);
    return BigInt(Math.floor((this.now - p.anchor) / PERIOD_SECONDS));
  }

  // ------------------------------------------------------------------ PlansChain

  async readPlan(planId: bigint): Promise<PlanSnapshot | undefined> {
    const p = this.plans.get(planId);
    if (!p) return undefined;
    const period = this.now < p.anchor ? 0n : this.periodOf(planId);
    const spent = this.spent.get(`${planId}:${period}`) ?? 0n;
    const live = !p.revoked && this.now >= p.anchor && this.now < p.expiry && p.permissionValid;
    const { permissionValid: _valid, ...plan } = p;
    return {
      plan,
      period,
      spent,
      remaining: live ? p.weeklyCap - spent : 0n,
      walletBalance: this.balances.get(p.owner.toLowerCase()) ?? 0n,
      blockNumber: BigInt(this.head),
      blockTimestamp: this.now,
    };
  }

  async isRequestUsed(planId: bigint, requestId: Hex): Promise<boolean> {
    return this.used.has(`${planId}:${requestId.toLowerCase()}`);
  }

  async simulateExecute(args: ExecuteArgs): Promise<SimulationResult> {
    const error = await this.check(args);
    return error ? { ok: false, error, detail: "" } : { ok: true };
  }

  async sendExecute(args: ExecuteArgs): Promise<Hex> {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error("nonce too low");
    }
    const error = await this.check(args);
    const hash = keccak256(toHex(`tx-${this.sent.length}-${args.request.requestId}`));
    this.sent.push(args);
    this.mine();
    if (error) {
      this.receipts.set(hash, { status: "reverted", blockNumber: BigInt(this.head) });
      return hash;
    }
    const req = args.request;
    const key = `${req.planId}:${req.period}`;
    this.spent.set(key, (this.spent.get(key) ?? 0n) + req.amount);
    this.used.add(`${req.planId}:${req.requestId.toLowerCase()}`);
    const p = this.mustPlan(req.planId);
    const owner = p.owner.toLowerCase();
    this.balances.set(owner, (this.balances.get(owner) ?? 0n) - req.amount);
    const args2 = { planId: req.planId, requestId: req.requestId, signer: p.signer, version: p.version, period: req.period, amount: req.amount, recipient: req.recipient, stock: req.stock, roundId: args.observation.roundId, price: args.observation.price };
    this.logs.push(this.log("Spent", args2, hash));
    this.receipts.set(hash, { status: "success", blockNumber: BigInt(this.head) });
    return hash;
  }

  async waitForReceipt(hash: Hex): Promise<TxOutcome | undefined> {
    return this.stallReceipts ? undefined : this.receipts.get(hash);
  }

  async getReceipt(hash: Hex): Promise<TxOutcome | undefined> {
    return this.receipts.get(hash);
  }

  async isWalletOwner(wallet: Address, eoa: Address): Promise<boolean> {
    return this.walletOwners.get(wallet.toLowerCase())?.has(eoa.toLowerCase()) ?? false;
  }

  async isManagerOwner(wallet: Address): Promise<boolean> {
    return this.managerOwners.has(wallet.toLowerCase());
  }

  async predictWallet(eoa: Address, nonce: bigint): Promise<Address> {
    return getAddress(`0x${keccak256(toHex(`${eoa.toLowerCase()}-${nonce}`)).slice(26)}`);
  }

  async hasCode(address: Address): Promise<boolean> {
    return this.walletOwners.has(address.toLowerCase());
  }

  // ------------------------------------------------------------------ LogSource

  async getBlockNumber(): Promise<bigint> {
    return BigInt(this.head - this.lag);
  }

  async getLogs(fromBlock: bigint, toBlock: bigint): Promise<PlansLog[]> {
    return this.logs.filter((l) => l.blockNumber >= fromBlock && l.blockNumber <= toBlock);
  }

  async getBlockHash(blockNumber: bigint): Promise<Hex | undefined> {
    const n = Number(blockNumber);
    if (n > this.head - this.lag || this.hiddenBlocks.has(n)) return undefined;
    return this.blocks[n]?.hash;
  }

  // ------------------------------------------------------------------ internals

  private async check(args: ExecuteArgs): Promise<string | undefined> {
    const req = args.request;
    const p = this.plans.get(req.planId);
    if (!p) return "PlanNotFound";
    if (p.revoked) return "PlanIsRevoked";
    if (req.version !== p.version) return "VersionMismatch";
    const signer = await recoverSpendRequestSigner({ chainId: this.chainId, plansContract: this.plansAddress }, req, args.agentSignature);
    if (signer.toLowerCase() !== p.signer.toLowerCase()) return "BadAgentSignature";
    if (this.now > req.expiry) return "RequestExpired";
    if (req.period !== this.periodOf(req.planId)) return "WrongPeriod";
    if (this.used.has(`${req.planId}:${req.requestId.toLowerCase()}`)) return "RequestAlreadyUsed";
    const spent = this.spent.get(`${req.planId}:${req.period}`) ?? 0n;
    if (req.amount > p.weeklyCap - spent) return "CapExceeded";
    if (args.observation.requestId.toLowerCase() !== req.requestId.toLowerCase()) return "ObservationMismatch";
    return undefined;
  }

  private mustPlan(planId: bigint): FakePlan {
    const p = this.plans.get(planId);
    if (!p) throw new Error(`no plan ${planId}`);
    return p;
  }

  private emit(name: PlansLog["name"], args: Record<string, unknown>): void {
    this.mine();
    this.logs.push(this.log(name, args, keccak256(toHex(`${name}-${this.head}`))));
  }

  private log(name: PlansLog["name"], args: Record<string, unknown>, txHash: Hex): PlansLog {
    const block = this.blocks[this.head] as Block;
    const index = this.logs.filter((l) => Number(l.blockNumber) === block.number).length;
    return { name, args, txHash, logIndex: index, blockNumber: BigInt(block.number), blockHash: block.hash };
  }
}

function blockHash(number: number, fork: number): Hex {
  return keccak256(toHex(`block-${number}-fork-${fork}`));
}

/** A live-looking TSLAc reading taken at the given time. */
export function liveReading(nowSec: number, price = 40_588_400_000n): FeedReading {
  return {
    source: "live",
    sourceChainId: BASE_MAINNET_CHAIN_ID,
    symbol: PINNED_STOCK.symbol,
    token: PINNED_STOCK.token,
    feed: PINNED_STOCK.feed,
    roundId: 7_001n,
    answeredInRound: 7_001n,
    answer: price,
    priceDecimals: 8,
    sourceTimestamp: nowSec - 60,
    multiplierWad: 1_000_000_000_000_000_000n,
    paused: false,
    blockNumber: 1n,
    blockTimestamp: nowSec - 2,
    observedAt: nowSec,
  };
}

/** Signs live observations offline; replays the real stale fixture; can be told the source is down. */
export class FakeMarket implements MarketData {
  unavailable = false;
  readonly calls: MarketMode[] = [];
  private readonly fixtures: MarketData;

  constructor(
    private readonly clock: () => number,
    /** null: no observation signer is configured. */
    private readonly signer: LocalAccount | null = keys.observer,
  ) {
    const signerOption = { signer: signer ?? undefined };
    this.fixtures = createMarketData({ mainnetRpcUrl: "http://127.0.0.1:9", ...signerOption, ttlSec: 300, alwaysOpen: true, allowFixtures: true, nowSec: clock });
  }

  async observe(binding: Parameters<MarketData["observe"]>[0], mode: MarketMode): Promise<MarketQuote> {
    this.calls.push(mode);
    const policy = marketPolicy(true);
    if (mode === "fixture:stale") return this.fixtures.observe(binding, mode);
    if (this.unavailable) return { kind: "unavailable", mode, reason: "source_unavailable", policy };
    const now = this.clock();
    const record = await observeAndSign({ reading: liveReading(now), binding, policy, nowSec: now, ttlSec: 300, ...(this.signer ? { signer: this.signer } : {}) });
    return { kind: "observed", mode, record, catalogReference: undefined, policy };
  }
}

export interface TempStore {
  readonly store: Store;
  readonly path: string;
  cleanup(): void;
}

export function tempStore(): TempStore {
  const dir = mkdtempSync(join(tmpdir(), "agent-bank-test-"));
  const path = join(dir, "bank.sqlite");
  const store = new Store(path);
  return {
    store,
    path,
    cleanup() {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function signedRequest(
  chain: FakeChain,
  agent: LocalAccount,
  planId: bigint,
  amount: bigint,
  key: string,
  overrides: Partial<SpendRequest> = {},
): Promise<{ request: SpendRequest; signature: Hex }> {
  const p = chain.plans.get(planId);
  if (!p) throw new Error(`no plan ${planId}`);
  const request: SpendRequest = {
    planId,
    version: p.version,
    stock: p.stock,
    amount,
    period: chain.periodOf(planId),
    recipient: p.payee,
    expiry: chain.now + 600,
    requestId: requestIdFor(planId, key),
    ...overrides,
  };
  const signature = await signSpendRequest(agent, { chainId: chain.chainId, plansContract: chain.plansAddress }, request);
  return { request, signature };
}

export function testConfig(dbPath: string): BankConfig {
  return {
    chainId: 84532,
    sepoliaRpcUrl: "http://127.0.0.1:9",
    mainnetRpcUrl: "http://127.0.0.1:9",
    plansAddress: PLANS,
    relayerKey: undefined,
    observationSignerKey: undefined,
    demoPayee: PAYEE,
    dbPath,
    port: 0,
    publicUrl: "http://localhost:8787",
    dashboardOrigin: "http://localhost:5173",
    confirmations: 2,
    indexerStartBlock: 0n,
    indexerPollMs: 1000,
    indexerMaxRange: 2000,
    reorgWindowBlocks: 64,
    receiptTimeoutMs: 1000,
    observationTtlSec: 300,
    marketAlwaysOpen: true,
    allowFixtures: true,
    builderCode: undefined,
    explorerUrl: "https://sepolia.basescan.org",
    dashboardDir: undefined,
  };
}
