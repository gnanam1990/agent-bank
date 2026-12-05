import { describe, expect, it } from "vitest";
import { readFeed, type FeedClient, type ReadCall } from "../src/feed.js";
import { ORACLE_REGISTRY } from "../src/constants.js";
import { TSLA_ANSWER, TSLA_FEED, TSLA_ROUND, TSLA_TOKEN, TSLA_UPDATED_AT } from "./fixtures.js";

const BLOCK = 39_000_000n;
const STOCK = { token: TSLA_TOKEN, feed: TSLA_FEED, symbol: "TSLAc" };

function fakeClient(overrides: Partial<Record<string, unknown>> = {}, chainId = 8453): FeedClient & { calls: ReadCall[] } {
  const calls: ReadCall[] = [];
  const answers: Record<string, unknown> = {
    latestRoundData: [TSLA_ROUND, TSLA_ANSWER, BigInt(TSLA_UPDATED_AT - 13), BigInt(TSLA_UPDATED_AT), TSLA_ROUND],
    decimals: 8,
    getOracleParams: [10n ** 18n, false],
    ...overrides,
  };
  return {
    calls,
    async getChainId() {
      return chainId;
    },
    async getBlock() {
      return { number: BLOCK, timestamp: BigInt(TSLA_UPDATED_AT + 100) };
    },
    async readContract(call: ReadCall) {
      calls.push(call);
      return answers[call.functionName];
    },
  };
}

describe("readFeed", () => {
  it("reads round, price, decimals and registry state at one pinned block", async () => {
    const client = fakeClient();
    const reading = await readFeed(client, STOCK, () => TSLA_UPDATED_AT + 120);
    expect(reading).toEqual({
      source: "live",
      sourceChainId: 8453,
      symbol: "TSLAc",
      token: TSLA_TOKEN,
      feed: TSLA_FEED,
      roundId: TSLA_ROUND,
      answeredInRound: TSLA_ROUND,
      answer: TSLA_ANSWER,
      priceDecimals: 8,
      sourceTimestamp: TSLA_UPDATED_AT,
      multiplierWad: 10n ** 18n,
      paused: false,
      blockNumber: BLOCK,
      blockTimestamp: TSLA_UPDATED_AT + 100,
      observedAt: TSLA_UPDATED_AT + 120,
    });
    expect(client.calls.every((c) => c.blockNumber === BLOCK)).toBe(true);
    const registryCall = client.calls.find((c) => c.functionName === "getOracleParams");
    expect(registryCall?.address).toBe(ORACLE_REGISTRY);
    expect(registryCall?.args).toEqual([TSLA_TOKEN]);
  });

  it("reports the registry pause flag", async () => {
    const reading = await readFeed(fakeClient({ getOracleParams: [10n ** 18n, true] }), STOCK, () => 1);
    expect(reading.paused).toBe(true);
  });

  it("M3 asks the RPC for its chain and refuses anything but Base Mainnet", async () => {
    const client = fakeClient({}, 84532);
    await expect(readFeed(client, STOCK, () => 1)).rejects.toThrow(/chain 84532/);
    expect(client.calls).toEqual([]);
  });

  it("rejects a malformed contract response", async () => {
    await expect(readFeed(fakeClient({ latestRoundData: ["x"] }), STOCK, () => 1)).rejects.toThrow(/latestRoundData/);
    await expect(readFeed(fakeClient({ decimals: 99 }), STOCK, () => 1)).rejects.toThrow(/decimals/);
    await expect(readFeed(fakeClient({ getOracleParams: [1n] }), STOCK, () => 1)).rejects.toThrow(/getOracleParams/);
  });
});
