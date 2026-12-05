import type { PreparedCall } from "@agent-bank/sdk";
import type { EIP1193Provider } from "viem";
import { describe, expect, it, vi } from "vitest";
import { createInjectedWallet, getInjectedProvider, requireInjectedWallet, toWalletError, WalletError } from "../../src/lib/wallet";
import { EOA, OWNER, TX } from "../fixtures";

const BASE_SEPOLIA_HEX = "0x14a34";

interface FakeOptions {
  accounts?: string[];
  chainId?: string;
  unknownChain?: boolean;
  fail?: Partial<Record<string, { code: number; message: string }>>;
}

function fakeProvider(options: FakeOptions = {}) {
  let chainId = options.chainId ?? BASE_SEPOLIA_HEX;
  let chainAdded = !options.unknownChain;
  const calls: Array<{ method: string; params: unknown }> = [];
  const request = vi.fn(async ({ method, params }: { method: string; params?: unknown }) => {
    calls.push({ method, params });
    const failure = options.fail?.[method];
    if (failure) throw Object.assign(new Error(failure.message), failure);
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return options.accounts ?? [EOA.toLowerCase()];
      case "eth_chainId":
        return chainId;
      case "wallet_switchEthereumChain":
        if (!chainAdded) throw Object.assign(new Error("Unrecognized chain"), { code: 4902 });
        chainId = (params as Array<{ chainId: string }>)[0]?.chainId ?? chainId;
        return null;
      case "wallet_addEthereumChain":
        chainAdded = true;
        return null;
      case "personal_sign":
        return `0x${"11".repeat(65)}`;
      case "eth_sendTransaction":
        return TX;
      case "eth_blockNumber":
        return "0x10";
      case "eth_getTransactionReceipt":
        return {
          transactionHash: TX,
          blockHash: `0x${"22".repeat(32)}`,
          blockNumber: "0x10",
          status: "0x1",
          from: EOA,
          to: OWNER,
          cumulativeGasUsed: "0x1",
          gasUsed: "0x1",
          effectiveGasPrice: "0x1",
          logs: [],
          logsBloom: `0x${"00".repeat(256)}`,
          transactionIndex: "0x0",
          type: "0x2",
          contractAddress: null,
        };
      default:
        throw Object.assign(new Error(`unsupported ${method}`), { code: 4200 });
    }
  });
  return { provider: { request, on: vi.fn(), removeListener: vi.fn() } as unknown as EIP1193Provider, calls };
}

const call: PreparedCall = { chainId: 84532, from: EOA, to: OWNER, data: "0xabcdef", value: "0", description: "Create plan" };

describe("getInjectedProvider / requireInjectedWallet", () => {
  it("finds window.ethereum when it has request()", () => {
    const { provider } = fakeProvider();
    expect(getInjectedProvider({ ethereum: provider })).toBe(provider);
    expect(getInjectedProvider({ ethereum: {} })).toBeNull();
    expect(getInjectedProvider(null)).toBeNull();
    expect(getInjectedProvider()).toBeNull();
  });

  it("throws a no_wallet error without an injected provider", () => {
    expect(() => requireInjectedWallet({})).toThrow(WalletError);
    expect(requireInjectedWallet({ ethereum: fakeProvider().provider })).toBeDefined();
  });
});

describe("createInjectedWallet", () => {
  it("connects and returns the checksummed first account", async () => {
    const wallet = createInjectedWallet(fakeProvider().provider);
    await expect(wallet.connect()).resolves.toBe(EOA);
  });

  it("reports no account and a rejected connection", async () => {
    await expect(createInjectedWallet(fakeProvider({ accounts: [] }).provider).connect()).rejects.toMatchObject({ code: "no_account" });
    const rejecting = fakeProvider({ fail: { eth_requestAccounts: { code: 4001, message: "User rejected" } } });
    await expect(createInjectedWallet(rejecting.provider).connect()).rejects.toMatchObject({ code: "rejected" });
  });

  it("signs a message with personal_sign", async () => {
    const { provider, calls } = fakeProvider();
    const signature = await createInjectedWallet(provider).signMessage(EOA, "hello");
    expect(signature).toBe(`0x${"11".repeat(65)}`);
    expect(calls.some((c) => c.method === "personal_sign")).toBe(true);
  });

  it("maps a rejected signature", async () => {
    const { provider } = fakeProvider({ fail: { personal_sign: { code: 4001, message: "User rejected" } } });
    await expect(createInjectedWallet(provider).signMessage(EOA, "hello")).rejects.toMatchObject({ code: "rejected" });
  });

  it("sends a prepared call on Base Sepolia", async () => {
    const { provider, calls } = fakeProvider();
    await expect(createInjectedWallet(provider).sendCall(call)).resolves.toBe(TX);
    const sent = calls.find((c) => c.method === "eth_sendTransaction");
    expect(sent?.params).toEqual([expect.objectContaining({ from: EOA, to: OWNER, data: "0xabcdef" })]);
  });

  it("switches to Base Sepolia, adding it when the wallet does not know it", async () => {
    const { provider, calls } = fakeProvider({ chainId: "0x1", unknownChain: true });
    await expect(createInjectedWallet(provider).sendCall(call)).resolves.toBe(TX);
    const methods = calls.map((c) => c.method);
    expect(methods).toContain("wallet_addEthereumChain");
    expect(methods.filter((m) => m === "wallet_switchEthereumChain")).toHaveLength(2);
  });

  it("refuses calls for other chains or from another account", async () => {
    const wallet = createInjectedWallet(fakeProvider().provider);
    await expect(wallet.sendCall({ ...call, chainId: 1 })).rejects.toMatchObject({ code: "wrong_chain" });
    const other = createInjectedWallet(fakeProvider({ accounts: [OWNER] }).provider);
    await expect(other.sendCall(call)).rejects.toMatchObject({ code: "wrong_account" });
  });

  it("maps a rejected transaction and a failed chain switch", async () => {
    const rejected = fakeProvider({ fail: { eth_sendTransaction: { code: 4001, message: "User rejected" } } });
    await expect(createInjectedWallet(rejected.provider).sendCall(call)).rejects.toMatchObject({ code: "rejected" });
    const noSwitch = fakeProvider({ chainId: "0x1", fail: { wallet_switchEthereumChain: { code: 4001, message: "User rejected" } } });
    await expect(createInjectedWallet(noSwitch.provider).sendCall(call)).rejects.toMatchObject({ code: "rejected" });
  });

  it("waits for a receipt", async () => {
    const wallet = createInjectedWallet(fakeProvider().provider, { pollingIntervalMs: 10 });
    await expect(wallet.waitForReceipt(TX as `0x${string}`)).resolves.toBe("success");
  });

  it("maps a failed receipt wait", async () => {
    const { provider } = fakeProvider({ fail: { eth_getTransactionReceipt: { code: -32000, message: "rpc down" }, eth_blockNumber: { code: -32000, message: "rpc down" } } });
    const wallet = createInjectedWallet(provider, { pollingIntervalMs: 10, receiptTimeoutMs: 200 });
    await expect(wallet.waitForReceipt(TX as `0x${string}`)).rejects.toMatchObject({ code: "failed" });
  });
});

describe("toWalletError", () => {
  it("passes WalletErrors through and wraps the rest", () => {
    const original = new WalletError("wrong_chain", "x");
    expect(toWalletError(original, "tx")).toBe(original);
    expect(toWalletError({ code: 4001 }, "tx").code).toBe("rejected");
    expect(toWalletError(new Error("boom"), "tx").message).toContain("boom");
    expect(toWalletError("weird", "tx").message).toContain("unknown error");
  });
});
