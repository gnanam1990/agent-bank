import { Attribution } from "ox/erc8021";
import {
  BaseError,
  BlockNotFoundError,
  ContractFunctionRevertedError,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  createPublicClient,
  createWalletClient,
  http,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { ERC20_ABI, PLANS_ABI, SMART_WALLET_ABI, SMART_WALLET_FACTORY_ABI, smartWalletOwners } from "./abi.js";
import type { ExecuteArgs, LogSource, PlansChain, PlansLog, SimulationResult } from "./ports.js";

export interface ViemChainOptions {
  readonly rpcUrl: string;
  readonly plansAddress: Address;
  readonly token: Address;
  readonly manager: Address;
  readonly factory: Address;
  readonly relayerKey?: Hex;
  /** Base Builder Code appended to relayed transactions as an ERC-8021 data suffix. */
  readonly builderCode?: string;
}

const EVENT_NAMES = new Set(["PlanCreated", "AgentReplaced", "PlanRevoked", "Spent"]);

/** ERC-8021 suffix for a Builder Code, or undefined when none is configured. */
export function builderCodeSuffix(code: string | undefined): Hex | undefined {
  return code ? Attribution.toDataSuffix({ codes: [code] }) : undefined;
}

function toJsonSafe(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

function executeArgs(args: ExecuteArgs) {
  return [args.request, args.agentSignature, args.observation, args.observationSignature] as const;
}

/** viem adapter for Base Sepolia (or a local fork of it): plan reads, simulation, relay and log reads. */
export function createViemChain(opts: ViemChainOptions): PlansChain & LogSource {
  const transport = http(opts.rpcUrl, { retryCount: 2, timeout: 20_000 });
  const client = createPublicClient({ chain: baseSepolia, transport });
  const relayer = opts.relayerKey ? privateKeyToAccount(opts.relayerKey) : undefined;
  const wallet = relayer ? createWalletClient({ chain: baseSepolia, transport, account: relayer }) : undefined;
  const dataSuffix = builderCodeSuffix(opts.builderCode);
  const plans = opts.plansAddress;

  return {
    chainId: baseSepolia.id,
    plansAddress: plans,

    async readPlan(planId) {
      const block = await client.getBlock({ blockTag: "latest" });
      const at = { blockNumber: block.number };
      const plan = await client.readContract({ address: plans, abi: PLANS_ABI, functionName: "getPlan", args: [planId], ...at });
      if (plan.owner === zeroAddress) return undefined;
      const [period, remaining] = await Promise.all([
        client.readContract({ address: plans, abi: PLANS_ABI, functionName: "currentPeriod", args: [planId], ...at }),
        client.readContract({ address: plans, abi: PLANS_ABI, functionName: "remaining", args: [planId], ...at }),
      ]);
      const [spent, walletBalance] = await Promise.all([
        client.readContract({ address: plans, abi: PLANS_ABI, functionName: "spentInPeriod", args: [planId, period], ...at }),
        client.readContract({ address: opts.token, abi: ERC20_ABI, functionName: "balanceOf", args: [plan.owner], ...at }),
      ]);
      return {
        plan: {
          owner: plan.owner,
          signer: plan.signer,
          version: plan.version,
          revoked: plan.revoked,
          payee: plan.payee,
          stock: plan.stock,
          weeklyCap: plan.weeklyCap,
          anchor: plan.anchor,
          expiry: plan.expiry,
          permissionHash: plan.permissionHash,
        },
        period,
        spent,
        remaining,
        walletBalance,
        blockNumber: block.number,
        blockTimestamp: Number(block.timestamp),
      };
    },

    isRequestUsed(planId, requestId) {
      return client.readContract({ address: plans, abi: PLANS_ABI, functionName: "requestUsed", args: [planId, requestId] });
    },

    async simulateExecute(args): Promise<SimulationResult> {
      try {
        await client.simulateContract({
          address: plans,
          abi: PLANS_ABI,
          functionName: "execute",
          args: executeArgs(args),
          account: relayer?.address ?? zeroAddress,
        });
        return { ok: true };
      } catch (err) {
        const revert = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : null;
        if (revert instanceof ContractFunctionRevertedError) {
          return { ok: false, error: revert.data?.errorName ?? "execution_reverted", detail: toJsonSafe(revert.data?.args ?? []) };
        }
        throw err;
      }
    },

    async sendExecute(args) {
      if (!wallet) throw new Error("RELAYER_PRIVATE_KEY is not configured; the bank cannot relay debits");
      return wallet.writeContract({
        address: plans,
        abi: PLANS_ABI,
        functionName: "execute",
        args: executeArgs(args),
        ...(dataSuffix ? { dataSuffix } : {}),
      });
    },

    async waitForReceipt(hash, timeoutMs) {
      try {
        const receipt = await client.waitForTransactionReceipt({ hash, timeout: timeoutMs });
        return { status: receipt.status, blockNumber: receipt.blockNumber };
      } catch (err) {
        if (err instanceof WaitForTransactionReceiptTimeoutError) return undefined;
        throw err;
      }
    },

    async getReceipt(hash) {
      try {
        const receipt = await client.getTransactionReceipt({ hash });
        return { status: receipt.status, blockNumber: receipt.blockNumber };
      } catch (err) {
        if (err instanceof TransactionReceiptNotFoundError) return undefined;
        throw err;
      }
    },

    isWalletOwner(walletAddress, eoa) {
      return client.readContract({ address: walletAddress, abi: SMART_WALLET_ABI, functionName: "isOwnerAddress", args: [eoa] });
    },

    isManagerOwner(walletAddress) {
      return client.readContract({ address: walletAddress, abi: SMART_WALLET_ABI, functionName: "isOwnerAddress", args: [opts.manager] });
    },

    predictWallet(eoa, nonce) {
      return client.readContract({
        address: opts.factory,
        abi: SMART_WALLET_FACTORY_ABI,
        functionName: "getAddress",
        args: [smartWalletOwners(eoa, opts.manager), nonce],
      });
    },

    async hasCode(address) {
      const code = await client.getCode({ address });
      return code !== undefined && code !== "0x";
    },

    getBlockNumber() {
      return client.getBlockNumber({ cacheTime: 0 });
    },

    async getLogs(fromBlock, toBlock): Promise<PlansLog[]> {
      const logs = await client.getContractEvents({ address: plans, abi: PLANS_ABI, fromBlock, toBlock });
      return logs
        .filter((l) => !l.removed && EVENT_NAMES.has(l.eventName) && l.blockHash !== null && l.transactionHash !== null)
        .map((l) => ({
          name: l.eventName as PlansLog["name"],
          args: l.args as Record<string, unknown>,
          txHash: l.transactionHash as Hex,
          logIndex: Number(l.logIndex),
          blockNumber: l.blockNumber as bigint,
          blockHash: l.blockHash as Hex,
        }));
    },

    async getBlockHash(blockNumber) {
      try {
        return (await client.getBlock({ blockNumber })).hash;
      } catch (err) {
        if (err instanceof BlockNotFoundError) return undefined;
        throw err;
      }
    },
  };
}
