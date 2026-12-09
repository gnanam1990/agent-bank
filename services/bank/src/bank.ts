import { PINNED_STOCK } from "@agent-bank/market-data";
import { privateKeyToAccount } from "viem/accounts";
import { createApi } from "./api.js";
import { Auth } from "./auth.js";
import type { LogSource, PlansChain } from "./chain/ports.js";
import { createViemChain } from "./chain/viemChain.js";
import { BASE_SEPOLIA, type BankConfig } from "./config.js";
import { Store } from "./db/store.js";
import { Indexer } from "./indexer.js";
import { createMarketData, type MarketData } from "./market.js";
import { deliverDue } from "./outbox.js";
import { OwnerService } from "./owner.js";
import { RequestService } from "./requests.js";
import type { ViewContext } from "./views.js";

export type Logger = (message: string, err?: unknown) => void;

export interface BankOverrides {
  readonly chain?: PlansChain & LogSource;
  readonly market?: MarketData;
  readonly store?: Store;
  readonly nowSec?: () => number;
  readonly fetchFn?: typeof fetch;
  readonly log?: Logger;
  /** Development only: allow http:// and private-network webhook URLs. */
  readonly allowInsecureWebhooks?: boolean;
}

export interface Bank {
  readonly config: BankConfig;
  readonly store: Store;
  readonly chain: PlansChain & LogSource;
  readonly auth: Auth;
  readonly owner: OwnerService;
  readonly requests: RequestService;
  readonly indexer: Indexer;
  readonly app: ReturnType<typeof createApi>;
  /** One pass of every background job: index, reconcile, deliver webhooks. */
  runOnce(): Promise<void>;
  startLoops(): void;
  stop(): Promise<void>;
}

const RECONCILE_EVERY_MS = 15_000;
/** Most getLogs ranges one index run reads before yielding to the next poll. */
const CATCH_UP_TICKS = 100;
const DELIVER_EVERY_MS = 5_000;

/** Writes a log line to stderr. Callers pass no request bodies, keys or tokens. */
export function stderrLogger(message: string, err?: unknown): void {
  const detail = err instanceof Error ? `: ${err.message}` : err === undefined ? "" : `: ${String(err)}`;
  process.stderr.write(`[bank] ${new Date().toISOString()} ${message}${detail}\n`);
}

export function buildBank(config: BankConfig, overrides: BankOverrides = {}): Bank {
  const nowSec = overrides.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const log = overrides.log ?? stderrLogger;
  const store = overrides.store ?? new Store(config.dbPath);
  const chain =
    overrides.chain ??
    createViemChain({
      rpcUrl: config.sepoliaRpcUrl,
      plansAddress: config.plansAddress,
      token: BASE_SEPOLIA.usdc,
      manager: BASE_SEPOLIA.spendPermissionManager,
      factory: BASE_SEPOLIA.smartWalletFactory,
      ...(config.relayerKey ? { relayerKey: config.relayerKey } : {}),
      ...(config.builderCode ? { builderCode: config.builderCode } : {}),
    });
  const market =
    overrides.market ??
    createMarketData({
      mainnetRpcUrl: config.mainnetRpcUrl,
      signer: config.observationSignerKey ? privateKeyToAccount(config.observationSignerKey) : undefined,
      ttlSec: config.observationTtlSec,
      alwaysOpen: config.marketAlwaysOpen,
      allowFixtures: config.allowFixtures,
      nowSec,
      log,
    });

  store.bindDeployment(chain.chainId, chain.plansAddress);
  const token = { address: BASE_SEPOLIA.usdc, symbol: "USDC", decimals: BASE_SEPOLIA.usdcDecimals };
  const view: ViewContext = { store, chainId: chain.chainId, plansAddress: chain.plansAddress, explorerUrl: config.explorerUrl, token };
  const auth = new Auth({ store, chain, nowSec, publicUrl: config.publicUrl });
  const owner = new OwnerService({
    store,
    chain,
    auth,
    manager: BASE_SEPOLIA.spendPermissionManager,
    factory: BASE_SEPOLIA.smartWalletFactory,
    token: BASE_SEPOLIA.usdc,
    stock: PINNED_STOCK.token,
    demoPayee: config.demoPayee,
    nowSec,
  });
  const requests = new RequestService({ store, chain, market, receiptTimeoutMs: config.receiptTimeoutMs, nowSec });
  const indexer = new Indexer({
    store,
    source: chain,
    startBlock: Number(config.indexerStartBlock),
    confirmations: config.confirmations,
    reorgWindow: config.reorgWindowBlocks,
    maxRange: config.indexerMaxRange,
    nowSec,
    token,
  });
  const app = createApi({
    store,
    chain,
    auth,
    owner,
    requests,
    view,
    dashboardOrigin: config.dashboardOrigin,
    nowSec,
    allowInsecureWebhooks: overrides.allowInsecureWebhooks ?? false,
    log,
    ...(config.dashboardDir !== undefined ? { dashboardDir: config.dashboardDir } : {}),
  });

  const jobs = {
    index: () => indexer.catchUp(CATCH_UP_TICKS, () => stopped),
    reconcile: () => requests.reconcile(),
    // Dev mode (ALLOW_INSECURE_WEBHOOKS=1) may post to local http receivers; otherwise deliverDue's guarded transport.
    deliver: () => {
      const fetchFn = overrides.fetchFn ?? (overrides.allowInsecureWebhooks ? fetch : undefined);
      return deliverDue(store, { nowSec, ...(fetchFn ? { fetchFn } : {}) });
    },
  };
  const timers: NodeJS.Timeout[] = [];
  const running = new Set<Promise<unknown>>();
  let stopped = false;

  /** Run a job unless its previous run is still going; one failure never stops the loop. */
  const loop = (name: keyof typeof jobs, everyMs: number): void => {
    let busy = false;
    const timer = setInterval(() => {
      if (busy || stopped) return;
      busy = true;
      const run: Promise<unknown> = jobs[name]()
        .catch((err: unknown) => log(`${name} failed`, err))
        .finally(() => {
          busy = false;
          running.delete(run);
        });
      running.add(run);
    }, everyMs);
    timers.push(timer);
  };

  return {
    config,
    store,
    chain,
    auth,
    owner,
    requests,
    indexer,
    app,
    async runOnce() {
      await jobs.index();
      await jobs.reconcile();
      await jobs.deliver();
    },
    startLoops() {
      loop("index", config.indexerPollMs);
      loop("reconcile", RECONCILE_EVERY_MS);
      loop("deliver", DELIVER_EVERY_MS);
    },
    async stop() {
      stopped = true;
      for (const t of timers) clearInterval(t);
      await Promise.allSettled([...running]);
      if (!overrides.store) store.close();
    },
  };
}
