// Usage (from services/market-data):
//   npm run observe -- read
//   npm run observe -- sign --plans 0x… --plan 1 --request 0x…(32 bytes) --version 1 [--ttl 300]
// `read` needs no keys. `sign` reads OBSERVATION_SIGNER_PRIVATE_KEY from the repo's local .env.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { isAddress, isHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BASE_SEPOLIA_CHAIN_ID, PINNED_STOCK } from "./constants.js";
import { createFeedClient } from "./feed.js";
import { toJson } from "./json.js";
import { readPinnedStock } from "./pipeline.js";
import { DEFAULT_POLICY, assessReading } from "./policy.js";
import { observeAndSign } from "./service.js";

const envFile = resolve(import.meta.dirname, "../../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const signArgs = z.object({
  plans: z.string().refine((v) => isAddress(v), "--plans must be an address").transform((v) => v as Address),
  plan: z.coerce.bigint().positive(),
  request: z.string().refine((v) => isHex(v) && v.length === 66, "--request must be 32 bytes hex").transform((v) => v as Hex),
  version: z.coerce.number().int().positive().max(2 ** 32 - 1),
  ttl: z.coerce.number().int().positive().max(3600).default(300),
});

const nowSec = (): number => Math.floor(Date.now() / 1000);
const rpcUrl = process.env.BASE_MAINNET_RPC_URL || "https://mainnet.base.org";

function signerKey(): Hex {
  const key = process.env.OBSERVATION_SIGNER_PRIVATE_KEY;
  if (!key || !isHex(key) || key.length !== 66) throw new Error("OBSERVATION_SIGNER_PRIVATE_KEY is missing or malformed in .env");
  return key;
}

/** RPC errors echo the request URL, which often carries an API key. */
function redact(message: string): string {
  return message.split(rpcUrl).join("<BASE_MAINNET_RPC_URL>");
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { plans: { type: "string" }, plan: { type: "string" }, request: { type: "string" }, version: { type: "string" }, ttl: { type: "string" } },
  });
  const command = positionals[0];
  if (command !== "read" && command !== "sign") throw new Error("usage: observe <read|sign> [options]");

  // Validate arguments and the key before any network call.
  const args = command === "sign" ? signArgs.parse(values) : undefined;
  const key = command === "sign" ? signerKey() : undefined;

  const client = createFeedClient(rpcUrl);
  const result = await readPinnedStock({ pinned: PINNED_STOCK, fetchFn: fetch, client, now: nowSec });
  if (!result.ok) {
    process.stdout.write(toJson({ decision: "skip", reason: result.reason, stock: PINNED_STOCK }) + "\n");
    return;
  }

  if (!args || !key) {
    const assessment = assessReading(result.reading, DEFAULT_POLICY, nowSec());
    process.stdout.write(toJson({ reading: result.reading, assessment, catalogReference: result.catalogReference }) + "\n");
    return;
  }

  const record = await observeAndSign({
    reading: result.reading,
    binding: {
      plansContract: args.plans,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      planId: args.plan,
      requestId: args.request,
      version: args.version,
      asset: PINNED_STOCK.token,
      feed: PINNED_STOCK.feed,
    },
    policy: DEFAULT_POLICY,
    nowSec: nowSec(),
    ttlSec: args.ttl,
    signer: privateKeyToAccount(key),
  });
  process.stdout.write(toJson({ ...record, catalogReference: result.catalogReference }) + "\n");
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  process.stderr.write(`observe failed: ${redact(message)}\n`);
  process.exitCode = 1;
});
