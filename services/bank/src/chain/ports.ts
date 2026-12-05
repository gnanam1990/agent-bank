import type { Observation } from "@agent-bank/market-data";
import type { SpendRequest } from "@agent-bank/sdk";
import type { Address, Hex } from "viem";

/** StockAllowancePlans.Plan as read from chain. */
export interface PlanState {
  readonly owner: Address;
  readonly signer: Address;
  readonly version: number;
  readonly revoked: boolean;
  readonly payee: Address;
  readonly stock: Address;
  readonly weeklyCap: bigint;
  readonly anchor: number;
  readonly expiry: number;
  readonly permissionHash: Hex;
}

/** One consistent read of a plan, pinned to a single block. */
export interface PlanSnapshot {
  readonly plan: PlanState;
  readonly period: bigint;
  readonly spent: bigint;
  /** The contract's remaining(): zero when revoked, expired or the wallet permission is gone. */
  readonly remaining: bigint;
  readonly walletBalance: bigint;
  readonly blockNumber: bigint;
  readonly blockTimestamp: number;
}

export interface ExecuteArgs {
  readonly request: SpendRequest;
  readonly agentSignature: Hex;
  readonly observation: Observation;
  readonly observationSignature: Hex;
}

export type SimulationResult = { readonly ok: true } | { readonly ok: false; readonly error: string; readonly detail: string };

export interface TxOutcome {
  readonly status: "success" | "reverted";
  readonly blockNumber: bigint;
}

/** Everything the request service needs from Base Sepolia. The viem adapter implements it; tests fake it. */
export interface PlansChain {
  readonly chainId: number;
  readonly plansAddress: Address;
  readPlan(planId: bigint): Promise<PlanSnapshot | undefined>;
  isRequestUsed(planId: bigint, requestId: Hex): Promise<boolean>;
  simulateExecute(args: ExecuteArgs): Promise<SimulationResult>;
  /** Broadcast execute() from the relayer. Returns as soon as the node accepts the transaction. */
  sendExecute(args: ExecuteArgs): Promise<Hex>;
  /** Wait up to timeoutMs for inclusion; undefined on timeout (the outcome is then unknown, not failed). */
  waitForReceipt(hash: Hex, timeoutMs: number): Promise<TxOutcome | undefined>;
  getReceipt(hash: Hex): Promise<TxOutcome | undefined>;
  isWalletOwner(wallet: Address, eoa: Address): Promise<boolean>;
  isManagerOwner(wallet: Address): Promise<boolean>;
  predictWallet(eoa: Address, nonce: bigint): Promise<Address>;
  hasCode(address: Address): Promise<boolean>;
}

/** A decoded StockAllowancePlans log. */
export interface PlansLog {
  readonly name: "PlanCreated" | "AgentReplaced" | "PlanRevoked" | "Spent";
  readonly args: Readonly<Record<string, unknown>>;
  readonly txHash: Hex;
  readonly logIndex: number;
  readonly blockNumber: bigint;
  readonly blockHash: Hex;
}

/** What the indexer reads. Overlapping ranges are expected; the indexer deduplicates. */
export interface LogSource {
  readonly chainId: number;
  getBlockNumber(): Promise<bigint>;
  getLogs(fromBlock: bigint, toBlock: bigint): Promise<PlansLog[]>;
  /** Canonical hash at a height, or undefined if the node does not have that block. */
  getBlockHash(blockNumber: bigint): Promise<Hex | undefined>;
}
