/**
 * Judge walkthrough for the Stock Allowance, run against a live bank (npm start) and its chain.
 *
 *   setup:  smart wallet → funding check → owner sign-in → agents A and B → 20 test USDC weekly plan for A
 *   story:  A spends 12 → owner hands the plan to B → B asks 10, refused (8 left) → stale data skipped
 *           → B spends 8 → A's old key is refused → statement with explorer links
 *
 * Every owner transaction is sent from OWNER_PRIVATE_KEY, the owner's own key; the bank only prepares calldata.
 * Usage: npm run demo -w @agent-bank/bank [-- --step setup|story|all] [--fresh-plan] [--rehearsal-fund]
 * --rehearsal-fund only works against a local Anvil fork: it writes test balances directly into fork state.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BankApiError, BankClient, type PreparedCall, type RequestView } from "@agent-bank/sdk";
import { createPublicClient, createWalletClient, decodeEventLog, encodeAbiParameters, formatUnits, http, keccak256, parseUnits, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { ERC20_ABI, PLANS_ABI } from "../src/chain/abi.js";
import { BASE_SEPOLIA } from "../src/config.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const envFile = process.env.DEMO_ENV_FILE ?? resolve(repoRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const argv = process.argv.slice(2);
const flags = new Set(argv);
const step = argv.includes("--step") ? (argv[argv.indexOf("--step") + 1] ?? "all") : "all";
const BANK_URL = process.env.BANK_URL ?? "http://localhost:8787";
const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";
const EXPLORER = process.env.EXPLORER_URL ?? "https://sepolia.basescan.org";
const STATE_FILE = process.env.DEMO_STATE_FILE ?? resolve(here, "../data/demo-state.json");
const CAP = parseUnits(process.env.DEMO_WEEKLY_CAP_USDC ?? "20", 6);
const USDC_UNIT = 10n ** 6n;
const POLL_MS = 2_000;
const WAIT_LIMIT_MS = 180_000;
const MARKET_RETRIES = 3;
const MARKET_RETRY_MS = 5_000;
const REHEARSAL_USDC = 100n * USDC_UNIT;
/** FiatTokenV2_2 keeps balances in the mapping at storage slot 9. */
const FIAT_TOKEN_BALANCE_SLOT = 9n;

interface DemoState {
  readonly wallet?: Address;
  readonly planId?: string;
  readonly agentKeys?: { readonly a: string; readonly b: string };
}
type Ready = { readonly wallet: Address; readonly planId: string; readonly agentKeys: { readonly a: string; readonly b: string }; readonly session: string };

const say = (line = ""): void => void process.stdout.write(`${line}\n`);
const usdc = (v: bigint | string): string => `${Number(formatUnits(BigInt(v), 6)).toFixed(2)} test USDC`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function requireKey(name: string): Hex {
  const v = process.env[name];
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} is not set in ${envFile}`);
  return v as Hex;
}

function loadState(): DemoState {
  return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as DemoState) : {};
}

function saveState(state: DemoState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

async function api<T>(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BANK_URL}${path}`, { method: init.method ?? "GET", headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { code: string; message: string } };
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${res.status} ${json.error?.code ?? ""}: ${json.error?.message ?? ""}`);
  return json;
}

const publicClient = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });

async function send(owner: PrivateKeyAccount, call: PreparedCall): Promise<Hex> {
  if (call.from.toLowerCase() !== owner.address.toLowerCase()) throw new Error(`prepared call is for ${call.from}, not ${owner.address}`);
  const wallet = createWalletClient({ chain: baseSepolia, transport: http(RPC_URL), account: owner });
  say(`  → sending: ${call.description}`);
  const hash = await wallet.sendTransaction({ to: call.to as Address, data: call.data as Hex, value: 0n });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  say(`    confirmed in block ${receipt.blockNumber}: ${EXPLORER}/tx/${hash}`);
  return hash;
}

async function waitFor<T>(label: string, probe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(POLL_MS);
  }
}

async function isAnvil(): Promise<boolean> {
  const version = await publicClient.request({ method: "web3_clientVersion" } as never).catch(() => "");
  return String(version).toLowerCase().includes("anvil");
}

/** Anvil-fork rehearsal only: give the owner gas and the wallet test USDC by editing fork state. */
async function rehearsalFund(owner: Address, wallet: Address): Promise<void> {
  if (!(await isAnvil())) throw new Error("--rehearsal-fund only runs against a local Anvil fork");
  const rpc = (method: string, params: unknown[]) => publicClient.request({ method, params } as never);
  await rpc("anvil_setBalance", [owner, toHex(10n ** 18n)]);
  const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [wallet, FIAT_TOKEN_BALANCE_SLOT]));
  await rpc("anvil_setStorageAt", [BASE_SEPOLIA.usdc, slot, toHex(REHEARSAL_USDC, { size: 32 })]);
  say(`  (rehearsal) funded the owner key with fork ETH and the wallet with ${usdc(REHEARSAL_USDC)} on the fork`);
}

async function signIn(owner: PrivateKeyAccount, wallet: Address): Promise<string> {
  const challenge = await api<{ nonce: string; message: string }>("/v1/auth/challenge", { method: "POST", body: { account: wallet, eoa: owner.address } });
  const signature = await owner.signMessage({ message: challenge.message });
  const session = await api<{ token: string }>("/v1/auth/verify", { method: "POST", body: { nonce: challenge.nonce, signature } });
  say(`  signed in as owner of ${wallet}`);
  return session.token;
}

async function ensureWallet(owner: PrivateKeyAccount): Promise<Address> {
  say("1. Owner smart wallet");
  const prepared = await api<{ wallet: Address; deployed: boolean; call: PreparedCall }>("/v1/wallets/prepare", { method: "POST", body: { from: owner.address } });
  if (flags.has("--rehearsal-fund")) await rehearsalFund(owner.address, prepared.wallet);
  if (!prepared.deployed) await send(owner, prepared.call);
  say(`  wallet ${prepared.wallet} (owners: your key and the SpendPermissionManager)`);

  say("2. Funding check");
  const balance = await publicClient.readContract({ address: BASE_SEPOLIA.usdc, abi: ERC20_ABI, functionName: "balanceOf", args: [prepared.wallet] });
  say(`  wallet holds ${usdc(balance)}`);
  if (balance < CAP) throw new Error(`fund ${prepared.wallet} with at least ${usdc(CAP)} from https://faucet.circle.com (Base Sepolia), then run again`);
  return prepared.wallet;
}

async function ensureAgents(session: string, known: DemoState["agentKeys"], agentA: Address, agentB: Address): Promise<{ a: string; b: string }> {
  say("4. Agents");
  const { agents } = await api<{ agents: { handle: string }[] }>("/v1/agents", { token: session });
  const slots = [
    { slot: "a", handle: "scout-a", displayName: "Scout A", signer: agentA },
    { slot: "b", handle: "scout-b", displayName: "Scout B", signer: agentB },
  ] as const;
  const issued: Record<string, string> = {};
  for (const { slot, handle, displayName, signer } of slots) {
    const saved = known?.[slot];
    if (agents.some((a) => a.handle === handle)) {
      if (!saved) throw new Error(`${handle} exists but its API key is not in ${STATE_FILE}; reset the bank database to rerun setup`);
      issued[slot] = saved;
      say(`  ${handle} already registered`);
      continue;
    }
    const created = await api<{ apiKey: string }>("/v1/agents", { method: "POST", token: session, body: { handle, displayName, signer } });
    issued[slot] = created.apiKey;
    say(`  registered ${handle} (${signer}); its API key is saved in ${STATE_FILE}`);
  }
  return { a: issued.a!, b: issued.b! };
}

async function createPlan(owner: PrivateKeyAccount, session: string): Promise<string> {
  const plan = await api<{ call: PreparedCall }>("/v1/plans/prepare", { method: "POST", token: session, body: { agentHandle: "scout-a", weeklyCap: CAP.toString() } });
  const hash = await send(owner, plan.call);
  const receipt = await publicClient.getTransactionReceipt({ hash });
  const created = receipt.logs
    .map((log) => {
      try {
        return decodeEventLog({ abi: PLANS_ABI, data: log.data, topics: log.topics });
      } catch {
        return undefined; // USDC, manager and wallet logs are not StockAllowancePlans events.
      }
    })
    .find((e) => e?.eventName === "PlanCreated");
  if (!created) throw new Error("PlanCreated not found in the receipt");
  return String((created.args as { planId: bigint }).planId);
}

async function setup(owner: PrivateKeyAccount, agentA: Address, agentB: Address): Promise<Ready> {
  const state = loadState();
  const wallet = await ensureWallet(owner);
  say("3. Owner sign-in");
  const session = await signIn(owner, wallet);
  const agentKeys = await ensureAgents(session, state.agentKeys, agentA, agentB);
  saveState({ ...state, wallet, agentKeys });

  say("5. Weekly plan");
  const reuse = state.planId && !flags.has("--fresh-plan");
  const planId = reuse ? state.planId! : await createPlan(owner, session);
  say(reuse ? `  reusing plan ${planId} (pass --fresh-plan for a new one)` : `  created plan ${planId}: ${usdc(CAP)} a week for scout-a`);
  saveState({ wallet, planId, agentKeys });
  await waitFor("the bank to index the plan", async () => (await api<{ plans: { planId: string }[] }>("/v1/plans", { token: session })).plans.find((p) => p.planId === planId));
  return { wallet, planId, agentKeys, session };
}

function show(label: string, r: RequestView): void {
  const fill = r.paperFill ? ` · ${r.paperFill.label}: ${r.paperFill.display} ${r.paperFill.symbol} @ $${r.paperFill.priceDisplay}` : "";
  const detail = r.status === "confirmed" ? `${r.execution?.explorerUrl ?? ""}${fill}` : `${r.reason ?? ""}: ${r.message ?? ""}`;
  say(`  ${label}: ${r.status.toUpperCase()} · ${detail}`);
}

async function staleSkip(client: BankClient, agent: PrivateKeyAccount, planId: bigint, idempotencyKey: string): Promise<void> {
  try {
    show("B 1 (stale playback)", await client.requestSpend({ agent, planId, amount: USDC_UNIT, idempotencyKey, marketData: "fixture:stale" }));
  } catch (err) {
    if (!(err instanceof BankApiError)) throw err;
    say(`  not shown: the bank refused playback fixtures (${err.code}); start it with ALLOW_FIXTURES=1 to show this step`);
  }
}

/**
 * A live read can fail for a moment (public RPC rate limits): the bank then skips without debiting. That skip is a
 * final answer for its key, so a retry is a new intent with a new key. Policy refusals are never retried.
 */
async function spendWithRetry(client: BankClient, agent: PrivateKeyAccount, planId: bigint, amount: bigint, baseKey: string): Promise<void> {
  for (let attempt = 0; attempt <= MARKET_RETRIES; attempt++) {
    const idempotencyKey = attempt === 0 ? baseKey : `${baseKey}-retry${attempt}`;
    const r = await client.requestSpend({ agent, planId, amount, idempotencyKey });
    show(attempt === 0 ? `B ${formatUnits(amount, 6)}` : `  retry ${attempt}`, r);
    if (r.status !== "skipped" || r.blockedBy !== "market_data" || r.reason !== "source_unavailable") return;
    say(`    the live read failed for a moment; nothing was debited. Retrying in ${MARKET_RETRY_MS / 1000}s with a new key.`);
    await sleep(MARKET_RETRY_MS);
  }
}

async function story(owner: PrivateKeyAccount, agentA: PrivateKeyAccount, agentB: PrivateKeyAccount, ctx: Ready): Promise<void> {
  const planId = BigInt(ctx.planId);
  const clientA = new BankClient({ baseUrl: BANK_URL, apiKey: ctx.agentKeys.a, timeoutMs: 120_000 });
  const clientB = new BankClient({ baseUrl: BANK_URL, apiKey: ctx.agentKeys.b, timeoutMs: 120_000 });
  const ownerClient = new BankClient({ baseUrl: BANK_URL, apiKey: ctx.session });
  const key = (name: string): string => `demo-p${planId}-${name}`;

  const start = await ownerClient.getPlan(planId);
  say(`6. Plan ${planId}: ${usdc(start.remaining)} of ${usdc(start.weeklyCap)} left; agent ${start.agent.handle ?? start.agent.signer}, version ${start.version}`);
  if (start.version !== 1 || start.remaining !== start.weeklyCap) say("  note: this plan is not fresh; run setup with --fresh-plan for the exact 20 → 12 → 8 story");

  say("7. Agent A spends 12");
  show("A 12", await clientA.requestSpend({ agent: agentA, planId, amount: 12n * USDC_UNIT, idempotencyKey: key("a-12"), purpose: "Weekly TSLAc allowance" }));

  say("8. Owner hands the plan to agent B");
  const handover = await ownerClient.prepareHandover(planId, "scout-b", owner.address);
  const hash = await send(owner, handover.call);
  await api(`/v1/actions/${handover.action.id}/submitted`, { method: "POST", token: ctx.session, body: { txHash: hash } });
  const moved = await waitFor("the handover to be indexed", async () => {
    const p = await ownerClient.getPlan(planId);
    return p.version > start.version && p.pendingActions.length === 0 ? p : undefined;
  });
  say(`  plan is now version ${moved.version}, agent ${moved.agent.handle ?? moved.agent.signer}; ${usdc(moved.remaining)} left`);

  say("9. Agent B asks for 10");
  show("B 10", await clientB.requestSpend({ agent: agentB, planId, amount: 10n * USDC_UNIT, idempotencyKey: key("b-10") }));

  say("10. Stale market data is skipped, never debited");
  await staleSkip(clientB, agentB, planId, key("b-stale"));

  say("11. Agent B spends the 8 that is left");
  await spendWithRetry(clientB, agentB, planId, 8n * USDC_UNIT, key("b-8"));

  say("12. Agent A's old key tries again");
  show("A 1", await clientA.requestSpend({ agent: agentA, planId, amount: USDC_UNIT, idempotencyKey: key("a-late") }));

  say("13. Statement");
  const receipts = await waitFor("receipts to confirm", async () => {
    const all = await ownerClient.listPlanReceipts(planId);
    return all.filter((r) => r.confirmed && !r.superseded).length >= 2 ? all : undefined;
  });
  const end = await ownerClient.getPlan(planId);
  say(`  ${usdc(end.remaining)} of ${usdc(end.weeklyCap)} left this week; nothing carries over`);
  for (const r of receipts.filter((x) => !x.superseded)) {
    const fill = r.paperFill ? ` · ${r.paperFill.label} ${r.paperFill.display} ${r.paperFill.symbol}` : "";
    say(`  receipt ${usdc(r.amount)} · ${r.agent.handle ?? r.agent.signer} · v${r.version} · ${r.explorerUrl}${fill}`);
  }
  const profile = await ownerClient.getPublicAgent("scout-b");
  say(`  public agent page: ${profile.displayName} (@${profile.handle}) · ${profile.trustLevel} · ${profile.loanHistory}`);
}

async function main(): Promise<void> {
  const owner = privateKeyToAccount(requireKey("OWNER_PRIVATE_KEY"));
  const agentA = privateKeyToAccount(requireKey("AGENT_A_PRIVATE_KEY"));
  const agentB = privateKeyToAccount(requireKey("AGENT_B_PRIVATE_KEY"));
  const health = await api<{ chainId: number; plansContract: string }>("/health");
  say(`Agent Bank at ${BANK_URL} · plans ${health.plansContract} · chain ${health.chainId}${(await isAnvil()) ? " (local Anvil fork rehearsal)" : ""}`);

  if (step === "setup" || step === "all") {
    const ctx = await setup(owner, agentA.address, agentB.address);
    if (step === "all") await story(owner, agentA, agentB, ctx);
    return;
  }
  if (step !== "story") throw new Error(`unknown --step ${step}; use setup, story or all`);
  const state = loadState();
  if (!state.wallet || !state.planId || !state.agentKeys) throw new Error(`run --step setup first (no state in ${STATE_FILE})`);
  const session = await signIn(owner, state.wallet);
  await story(owner, agentA, agentB, { wallet: state.wallet, planId: state.planId, agentKeys: state.agentKeys, session });
}

main().catch((err: unknown) => {
  process.stderr.write(`demo failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
