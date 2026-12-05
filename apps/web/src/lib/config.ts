export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const DEFAULT_BANK_URL = "http://localhost:8787";
export const DEFAULT_EXPLORER_URL = "https://sepolia.basescan.org";
export const FAUCET_URL = "https://faucet.circle.com";

/** Poll the statement this often while anything is pending, and this often otherwise. */
export const POLL_FAST_MS = 4_000;
export const POLL_IDLE_MS = 15_000;
/** After the owner sends a transaction, keep polling fast for this long so the indexer's result shows up. */
export const EXPECT_CHANGE_MS = 120_000;

/** Validate an http(s) base URL and drop trailing slashes; fall back when unset. Fails fast on a bad value. */
export function resolveBaseUrl(raw: string | undefined, fallback: string): string {
  const value = raw?.trim() ? raw.trim() : fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid URL in configuration: ${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`URL must be http(s): ${value}`);
  return value.replace(/\/+$/, "");
}

export function txUrl(explorerBase: string, hash: string): string {
  return `${explorerBase}/tx/${hash}`;
}

export function addressUrl(explorerBase: string, address: string): string {
  return `${explorerBase}/address/${address}`;
}
