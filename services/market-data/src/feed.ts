import { createPublicClient, http, type Address } from "viem";
import { base } from "viem/chains";
import { AGGREGATOR_V3_ABI, BASE_MAINNET_CHAIN_ID, ORACLE_REGISTRY, ORACLE_REGISTRY_ABI } from "./constants.js";
import type { FeedReading } from "./types.js";

export interface ReadCall {
  readonly address: Address;
  readonly abi: readonly unknown[];
  readonly functionName: string;
  readonly args?: readonly unknown[];
  readonly blockNumber: bigint;
}

/** The narrow chain surface the reader needs; easy to fake in tests. */
export interface FeedClient {
  getChainId(): Promise<number>;
  getBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(call: ReadCall): Promise<unknown>;
}

export interface StockRef {
  readonly token: Address;
  readonly feed: Address;
  readonly symbol: string;
}

export function createFeedClient(rpcUrl: string): FeedClient {
  const client = createPublicClient({ chain: base, transport: http(rpcUrl, { timeout: 15_000, retryCount: 2 }) });
  return {
    getChainId: () => client.getChainId(),
    getBlock: async () => {
      const block = await client.getBlock({ blockTag: "latest" });
      return { number: block.number, timestamp: block.timestamp };
    },
    readContract: (call) => client.readContract(call as Parameters<typeof client.readContract>[0]),
  };
}

function isBigints(value: unknown, length: number): value is readonly bigint[] {
  return Array.isArray(value) && value.length === length && value.every((v) => typeof v === "bigint");
}

/** Read the NAV feed and registry state for one stock at a single pinned block. */
export async function readFeed(client: FeedClient, stock: StockRef, now: () => number): Promise<FeedReading> {
  // Ask the RPC itself: a misconfigured URL must not produce readings labelled as Base Mainnet.
  const chainId = await client.getChainId();
  if (chainId !== BASE_MAINNET_CHAIN_ID) {
    throw new Error(`feed reader must use Base Mainnet (chain ${BASE_MAINNET_CHAIN_ID}), RPC reports chain ${chainId}`);
  }
  const block = await client.getBlock();
  const at = { blockNumber: block.number };
  const [round, decimals, params] = await Promise.all([
    client.readContract({ address: stock.feed, abi: AGGREGATOR_V3_ABI, functionName: "latestRoundData", ...at }),
    client.readContract({ address: stock.feed, abi: AGGREGATOR_V3_ABI, functionName: "decimals", ...at }),
    client.readContract({
      address: ORACLE_REGISTRY,
      abi: ORACLE_REGISTRY_ABI,
      functionName: "getOracleParams",
      args: [stock.token],
      ...at,
    }),
  ]);

  if (!isBigints(round, 5)) throw new Error("unexpected latestRoundData response");
  if (typeof decimals !== "number" || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("unexpected decimals response");
  }
  if (!Array.isArray(params) || params.length !== 2 || typeof params[0] !== "bigint" || typeof params[1] !== "boolean") {
    throw new Error("unexpected getOracleParams response");
  }
  const [roundId, answer, , updatedAt, answeredInRound] = round as readonly [bigint, bigint, bigint, bigint, bigint];

  return {
    source: "live",
    sourceChainId: BASE_MAINNET_CHAIN_ID,
    symbol: stock.symbol,
    token: stock.token,
    feed: stock.feed,
    roundId,
    answeredInRound,
    answer,
    priceDecimals: decimals,
    sourceTimestamp: Number(updatedAt),
    multiplierWad: params[0],
    paused: params[1],
    blockNumber: block.number,
    blockTimestamp: Number(block.timestamp),
    observedAt: now(),
  };
}
