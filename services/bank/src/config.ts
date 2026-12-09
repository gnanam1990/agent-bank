import { existsSync, readFileSync } from "node:fs";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { z } from "zod";

/** Base Sepolia addresses, mirrored from contracts/src/BaseSepolia.sol. */
export const BASE_SEPOLIA = {
  chainId: 84532,
  spendPermissionManager: "0xf85210B21cC50302F477BA56686d2019dC9b67Ad" as Address,
  smartWalletFactory: "0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a" as Address,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address,
  usdcDecimals: 6,
} as const;

const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "must be an address")
  .transform((v) => getAddress(v));
const privateKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key")
  .transform((v) => v as Hex);
const flag = z
  .enum(["0", "1", "true", "false"])
  .transform((v) => v === "1" || v === "true");
const empty = (v: unknown) => (v === "" ? undefined : v);

const envSchema = z.object({
  BASE_SEPOLIA_RPC_URL: z.string().url().default("https://sepolia.base.org"),
  BASE_MAINNET_RPC_URL: z.string().url().default("https://mainnet.base.org"),
  PLANS_ADDRESS: z.preprocess(empty, address.optional()),
  RELAYER_PRIVATE_KEY: z.preprocess(empty, privateKey.optional()),
  OBSERVATION_SIGNER_PRIVATE_KEY: z.preprocess(empty, privateKey.optional()),
  DEMO_PAYEE_ADDRESS: z.preprocess(empty, address.optional()),
  BANK_DB_PATH: z.string().default("data/bank.sqlite"),
  BANK_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  BANK_PUBLIC_URL: z.preprocess(empty, z.string().url().optional()),
  DASHBOARD_ORIGIN: z.preprocess(empty, z.string().optional()),
  // Set by Render on web services (https://<name>.onrender.com); the default for both URLs above when they are unset.
  RENDER_EXTERNAL_URL: z.preprocess(empty, z.string().url().optional()),
  // Built dashboard (apps/web/dist) for the bank to serve on its own origin; unset serves the API only.
  DASHBOARD_DIR: z.preprocess(empty, z.string().optional()),
  CONFIRMATIONS: z.coerce.number().int().min(0).max(64).default(2),
  INDEXER_START_BLOCK: z.preprocess(empty, z.coerce.bigint().optional()),
  INDEXER_POLL_MS: z.coerce.number().int().min(250).default(4000),
  // The public https://sepolia.base.org endpoint refuses eth_getLogs spans over 200 blocks.
  INDEXER_MAX_RANGE: z.coerce.number().int().min(1).max(100_000).default(200),
  REORG_WINDOW_BLOCKS: z.coerce.number().int().min(1).max(10_000).default(64),
  RECEIPT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  OBSERVATION_TTL_SEC: z.coerce.number().int().min(30).max(3600).default(300),
  MARKET_SESSION_ALWAYS_OPEN: z.preprocess(empty, flag.default(false)),
  ALLOW_FIXTURES: z.preprocess(empty, flag.default(true)),
  BUILDER_CODE: z.preprocess(empty, z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).optional()),
  EXPLORER_URL: z.string().url().default("https://sepolia.basescan.org"),
});

export interface BankConfig {
  readonly chainId: number;
  readonly sepoliaRpcUrl: string;
  readonly mainnetRpcUrl: string;
  readonly plansAddress: Address;
  readonly relayerKey: Hex | undefined;
  readonly observationSignerKey: Hex | undefined;
  readonly demoPayee: Address | undefined;
  readonly dbPath: string;
  readonly port: number;
  readonly publicUrl: string;
  readonly dashboardOrigin: string;
  readonly confirmations: number;
  readonly indexerStartBlock: bigint;
  readonly indexerPollMs: number;
  /** Largest block span asked of the node in one eth_getLogs call. */
  readonly indexerMaxRange: number;
  readonly reorgWindowBlocks: number;
  readonly receiptTimeoutMs: number;
  readonly observationTtlSec: number;
  /** Rehearsal override: treat the New York market session as open. Shown on every observation it affects. */
  readonly marketAlwaysOpen: boolean;
  readonly allowFixtures: boolean;
  readonly builderCode: string | undefined;
  readonly explorerUrl: string;
  /** Folder of the built dashboard to serve on the bank's origin; undefined serves the API only. */
  readonly dashboardDir: string | undefined;
}

const LOCAL_BANK_URL = "http://localhost:8787";
const LOCAL_DASHBOARD_ORIGIN = "http://localhost:5173";

interface DeploymentRecord {
  readonly plans?: string;
  readonly blockNumber?: number;
  readonly chainId?: number;
}

/** contracts/deployments/base-sepolia.json, written by scripts/deploy-base-sepolia.ps1 after a confirmed deploy. */
export function readDeploymentRecord(path: string): DeploymentRecord | undefined {
  if (!existsSync(path)) return undefined;
  // Windows PowerShell 5 and Notepad write UTF-8 with a byte-order mark, which JSON.parse rejects.
  return JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")) as DeploymentRecord;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * Validate settings from the environment. PLANS_ADDRESS and INDEXER_START_BLOCK fall back to the deployment
 * record so a fresh deploy needs no extra configuration.
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>, deployment?: DeploymentRecord): BankConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new ConfigError(`invalid bank settings: ${issues}`);
  }
  const e = parsed.data;
  const recorded = deployment?.plans && isAddress(deployment.plans, { strict: false }) ? getAddress(deployment.plans) : undefined;
  const plansAddress = e.PLANS_ADDRESS ?? recorded;
  if (!plansAddress) {
    throw new ConfigError("PLANS_ADDRESS is not set and contracts/deployments/base-sepolia.json has no deployment");
  }
  if (deployment?.chainId !== undefined && deployment.chainId !== BASE_SEPOLIA.chainId) {
    throw new ConfigError(`deployment record is for chain ${deployment.chainId}, expected ${BASE_SEPOLIA.chainId}`);
  }
  const startFromRecord = recorded === plansAddress && deployment?.blockNumber !== undefined ? BigInt(deployment.blockNumber) : 0n;
  return {
    chainId: BASE_SEPOLIA.chainId,
    sepoliaRpcUrl: e.BASE_SEPOLIA_RPC_URL,
    mainnetRpcUrl: e.BASE_MAINNET_RPC_URL,
    plansAddress,
    relayerKey: e.RELAYER_PRIVATE_KEY,
    observationSignerKey: e.OBSERVATION_SIGNER_PRIVATE_KEY,
    demoPayee: e.DEMO_PAYEE_ADDRESS,
    dbPath: e.BANK_DB_PATH,
    port: e.BANK_PORT,
    publicUrl: e.BANK_PUBLIC_URL ?? e.RENDER_EXTERNAL_URL ?? LOCAL_BANK_URL,
    dashboardOrigin: e.DASHBOARD_ORIGIN ?? e.RENDER_EXTERNAL_URL ?? LOCAL_DASHBOARD_ORIGIN,
    confirmations: e.CONFIRMATIONS,
    indexerStartBlock: e.INDEXER_START_BLOCK ?? startFromRecord,
    indexerPollMs: e.INDEXER_POLL_MS,
    indexerMaxRange: e.INDEXER_MAX_RANGE,
    reorgWindowBlocks: e.REORG_WINDOW_BLOCKS,
    receiptTimeoutMs: e.RECEIPT_TIMEOUT_MS,
    observationTtlSec: e.OBSERVATION_TTL_SEC,
    marketAlwaysOpen: e.MARKET_SESSION_ALWAYS_OPEN,
    allowFixtures: e.ALLOW_FIXTURES,
    builderCode: e.BUILDER_CODE,
    explorerUrl: e.EXPLORER_URL.replace(/\/+$/, ""),
    dashboardDir: e.DASHBOARD_DIR,
  };
}
