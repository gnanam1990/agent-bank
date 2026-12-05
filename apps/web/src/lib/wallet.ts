import type { PreparedCall } from "@agent-bank/sdk";
import { BaseError, createPublicClient, createWalletClient, custom, getAddress, type Address, type EIP1193Provider, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { BASE_SEPOLIA_CHAIN_ID } from "./config";

export type WalletErrorCode = "no_wallet" | "no_account" | "rejected" | "wrong_account" | "wrong_chain" | "failed";

export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

export interface InjectedWallet {
  connect(): Promise<Address>;
  signMessage(account: Address, message: string): Promise<Hex>;
  /** Send a bank-prepared call from its `from` key on Base Sepolia, switching or adding the chain if needed. */
  sendCall(call: PreparedCall): Promise<Hex>;
  waitForReceipt(hash: Hex): Promise<"success" | "reverted">;
}

export interface WalletOptions {
  readonly pollingIntervalMs?: number;
  readonly receiptTimeoutMs?: number;
}

const USER_REJECTED = 4001;
const UNRECOGNIZED_CHAIN = 4902;
const DEFAULT_RECEIPT_TIMEOUT_MS = 180_000;

function hasCode(err: unknown, code: number): boolean {
  const direct = (err as { code?: unknown } | null)?.code === code;
  if (direct) return true;
  return err instanceof BaseError && err.walk((e) => (e as { code?: unknown } | null)?.code === code) !== null;
}

/** Map provider failures to a WalletError the UI can explain. */
export function toWalletError(err: unknown, action: string): WalletError {
  if (err instanceof WalletError) return err;
  if (hasCode(err, USER_REJECTED)) return new WalletError("rejected", `You rejected the ${action} in your wallet.`);
  const detail = err instanceof BaseError ? err.shortMessage : err instanceof Error ? err.message : "unknown error";
  return new WalletError("failed", `The wallet could not complete the ${action}: ${detail}`);
}

export function getInjectedProvider(source: unknown = globalThis): EIP1193Provider | null {
  const candidate = (source as { ethereum?: unknown } | null)?.ethereum;
  if (candidate && typeof (candidate as { request?: unknown }).request === "function") return candidate as EIP1193Provider;
  return null;
}

export function createInjectedWallet(provider: EIP1193Provider, options: WalletOptions = {}): InjectedWallet {
  const transport = custom(provider);
  const pollingInterval = options.pollingIntervalMs ?? 2_000;
  const wallet = createWalletClient({ chain: baseSepolia, transport, pollingInterval });
  const reader = createPublicClient({ chain: baseSepolia, transport, pollingInterval });

  async function ensureChain(): Promise<void> {
    if ((await wallet.getChainId()) === BASE_SEPOLIA_CHAIN_ID) return;
    try {
      await wallet.switchChain({ id: BASE_SEPOLIA_CHAIN_ID });
    } catch (err) {
      if (!hasCode(err, UNRECOGNIZED_CHAIN)) throw toWalletError(err, "switch to Base Sepolia");
      await wallet.addChain({ chain: baseSepolia });
      await wallet.switchChain({ id: BASE_SEPOLIA_CHAIN_ID });
    }
    if ((await wallet.getChainId()) !== BASE_SEPOLIA_CHAIN_ID) {
      throw new WalletError("wrong_chain", "Switch your wallet to Base Sepolia (chain 84532) and try again.");
    }
  }

  return {
    async connect() {
      let accounts: readonly Address[];
      try {
        accounts = await wallet.requestAddresses();
      } catch (err) {
        throw toWalletError(err, "connection request");
      }
      const first = accounts[0];
      if (!first) throw new WalletError("no_account", "The wallet did not share an account. Unlock it and try again.");
      return getAddress(first);
    },

    async signMessage(account, message) {
      try {
        return await wallet.signMessage({ account, message });
      } catch (err) {
        throw toWalletError(err, "sign-in signature");
      }
    },

    async sendCall(call) {
      if (call.chainId !== BASE_SEPOLIA_CHAIN_ID) {
        throw new WalletError("wrong_chain", `The bank prepared a call for chain ${call.chainId}; this dashboard only sends on Base Sepolia.`);
      }
      try {
        const from = getAddress(call.from);
        const accounts = (await wallet.requestAddresses()).map((a) => getAddress(a));
        if (!accounts.includes(from)) {
          throw new WalletError("wrong_account", `Switch your wallet to the signing key ${from} and try again.`);
        }
        await ensureChain();
        return await wallet.sendTransaction({ account: from, chain: baseSepolia, to: getAddress(call.to), data: call.data as Hex, value: 0n });
      } catch (err) {
        throw toWalletError(err, "transaction");
      }
    },

    async waitForReceipt(hash) {
      try {
        const receipt = await reader.waitForTransactionReceipt({ hash, timeout: options.receiptTimeoutMs ?? DEFAULT_RECEIPT_TIMEOUT_MS });
        return receipt.status;
      } catch (err) {
        throw toWalletError(err, "confirmation wait");
      }
    },
  };
}

/** The injected wallet, or a WalletError telling the owner to install one. */
export function requireInjectedWallet(source: unknown = globalThis): InjectedWallet {
  const provider = getInjectedProvider(source);
  if (!provider) throw new WalletError("no_wallet", "No browser wallet found. Install Coinbase Wallet or MetaMask, then reload.");
  return createInjectedWallet(provider);
}
