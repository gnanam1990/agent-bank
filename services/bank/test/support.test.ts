import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PINNED_STOCK } from "@agent-bank/market-data";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBank } from "../src/bank.js";
import { ConfigError, loadConfig, readDeploymentRecord } from "../src/config.js";
import { createMarketData } from "../src/market.js";
import { backoffSec, deliverDue, enqueueEvent } from "../src/outbox.js";
import { FakeChain, FakeMarket, PLANS, WALLET, keys, tempStore, testConfig, type TempStore } from "./fakes.js";

const binding = { plansContract: PLANS, chainId: 84532, planId: 1n, requestId: `0x${"11".repeat(32)}` as const, version: 1, asset: PINNED_STOCK.token, feed: PINNED_STOCK.feed };

describe("loadConfig", () => {
  it("applies defaults and takes the plans address and start block from the deployment record", () => {
    const c = loadConfig({}, { plans: "0x00000000000000000000000000000000000a11ce", blockNumber: 123, chainId: 84532 });
    expect(c).toMatchObject({ plansAddress: PLANS, indexerStartBlock: 123n, port: 8787, confirmations: 2, allowFixtures: true, marketAlwaysOpen: false });
  });

  it("asks the node for at most 200 blocks of logs by default, the public Base Sepolia RPC's limit", () => {
    expect(loadConfig({ PLANS_ADDRESS: WALLET }).indexerMaxRange).toBe(200);
    expect(loadConfig({ PLANS_ADDRESS: WALLET, INDEXER_MAX_RANGE: "2000" }).indexerMaxRange).toBe(2000);
    expect(() => loadConfig({ PLANS_ADDRESS: WALLET, INDEXER_MAX_RANGE: "0" })).toThrow(/INDEXER_MAX_RANGE/);
  });

  it("prefers explicit settings, parses flags and trims the explorer URL", () => {
    const c = loadConfig({ PLANS_ADDRESS: WALLET, INDEXER_START_BLOCK: "9", MARKET_SESSION_ALWAYS_OPEN: "1", ALLOW_FIXTURES: "false", EXPLORER_URL: "https://x.test/", BUILDER_CODE: "" });
    expect(c).toMatchObject({ plansAddress: WALLET, indexerStartBlock: 9n, marketAlwaysOpen: true, allowFixtures: false, explorerUrl: "https://x.test", builderCode: undefined });
  });

  it("takes its public URL and dashboard origin from the host's external URL unless they are set", () => {
    const host = "https://agent-bank.onrender.com";
    expect(loadConfig({ PLANS_ADDRESS: WALLET, RENDER_EXTERNAL_URL: host })).toMatchObject({ publicUrl: host, dashboardOrigin: host });
    const explicit = loadConfig({ PLANS_ADDRESS: WALLET, RENDER_EXTERNAL_URL: host, BANK_PUBLIC_URL: "https://bank.test", DASHBOARD_ORIGIN: "https://app.test" });
    expect(explicit).toMatchObject({ publicUrl: "https://bank.test", dashboardOrigin: "https://app.test" });
    expect(loadConfig({ PLANS_ADDRESS: WALLET })).toMatchObject({ publicUrl: "http://localhost:8787", dashboardOrigin: "http://localhost:5173" });
    expect(() => loadConfig({ PLANS_ADDRESS: WALLET, RENDER_EXTERNAL_URL: "not a url" })).toThrow(/RENDER_EXTERNAL_URL/);
  });

  it("serves the built dashboard only when DASHBOARD_DIR names a folder", () => {
    expect(loadConfig({ PLANS_ADDRESS: WALLET }).dashboardDir).toBeUndefined();
    expect(loadConfig({ PLANS_ADDRESS: WALLET, DASHBOARD_DIR: "" }).dashboardDir).toBeUndefined();
    expect(loadConfig({ PLANS_ADDRESS: WALLET, DASHBOARD_DIR: "apps/web/dist" }).dashboardDir).toBe("apps/web/dist");
  });

  it("fails clearly on missing or invalid settings", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ PLANS_ADDRESS: "nope" })).toThrow(/PLANS_ADDRESS/);
    expect(() => loadConfig({ PLANS_ADDRESS: WALLET, RELAYER_PRIVATE_KEY: "0x12" })).toThrow(/private key/);
    expect(() => loadConfig({}, { plans: PLANS, chainId: 8453 })).toThrow(/chain 8453/);
  });

  it("reads a deployment record file when present", () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-bank-cfg-"));
    try {
      const file = join(dir, "base-sepolia.json");
      expect(readDeploymentRecord(file)).toBeUndefined();
      writeFileSync(file, JSON.stringify({ plans: PLANS, blockNumber: 5 }));
      expect(readDeploymentRecord(file)).toEqual({ plans: PLANS, blockNumber: 5 });
      // Windows PowerShell 5 and Notepad save UTF-8 with a byte-order mark, which JSON.parse rejects.
      writeFileSync(file, `﻿${JSON.stringify({ plans: PLANS, blockNumber: 6 })}`);
      expect(readDeploymentRecord(file)).toEqual({ plans: PLANS, blockNumber: 6 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("webhook delivery", () => {
  let db: TempStore;
  beforeEach(() => {
    db = tempStore();
    db.store.insertWebhookEndpoint({ id: "whe_1", owner: WALLET, url: "https://hooks.example.com/a", kid: "k1", secret: "s1", previous_kid: null, previous_secret: null, active: 1, created_at: 1 });
  });
  afterEach(() => db.cleanup());

  it("backs off 10s, 20s, 40s … up to one hour", () => {
    expect([1, 2, 3, 4].map(backoffSec)).toEqual([10, 20, 40, 80]);
    expect(backoffSec(20)).toBe(3600);
    expect(backoffSec(0)).toBe(10);
  });

  it("retries failed deliveries with backoff, then gives up without touching the event", async () => {
    enqueueEvent(db.store, { owner: WALLET, type: "plan.skipped", resource: { kind: "request", id: "req_1" }, data: {}, dedupeKey: "d1", now: 100 });
    enqueueEvent(db.store, { owner: WALLET, type: "plan.skipped", resource: { kind: "request", id: "req_1" }, data: {}, dedupeKey: "d1", now: 100 });
    expect(db.store.listOutbox(WALLET)).toHaveLength(1);
    const eventId = db.store.listOutbox(WALLET)[0]!.event_id;

    let now = 100;
    const failing = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await deliverDue(db.store, { fetchFn: failing, nowSec: () => now, maxAttempts: 2 })).toBe(0);
    expect(db.store.deliveryState(eventId, "whe_1")).toMatchObject({ attempts: 1 });
    expect(await deliverDue(db.store, { fetchFn: failing, nowSec: () => now })).toBe(0); // not due yet
    now += 10;
    const throwing = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    await deliverDue(db.store, { fetchFn: throwing, nowSec: () => now, maxAttempts: 2 });
    expect(db.store.deliveryState(eventId, "whe_1")).toMatchObject({ state: "failed", attempts: 2 });
    expect(db.store.listOutbox(WALLET)).toHaveLength(1);
  });
});

describe("market data", () => {
  it("reports fixtures as unavailable when fixtures are disabled", async () => {
    const market = createMarketData({ mainnetRpcUrl: "http://127.0.0.1:9", signer: keys.observer, ttlSec: 300, alwaysOpen: true, allowFixtures: false });
    expect(await market.observe(binding, "fixture:stale")).toMatchObject({ kind: "unavailable", reason: "fixtures_disabled" });
  });

  it("turns a failing live source into a skip reason, never a debit", async () => {
    const failing = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const logged: string[] = [];
    const market = createMarketData({ mainnetRpcUrl: "http://127.0.0.1:9/secret-key", signer: keys.observer, ttlSec: 300, alwaysOpen: false, allowFixtures: true, fetchFn: failing, log: (l) => logged.push(l) });
    expect(await market.observe(binding, "live")).toMatchObject({ kind: "unavailable", reason: "source_unavailable" });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^live market read failed: /);
    expect(logged[0]).not.toContain("secret-key");
  });
});

describe("background loops", () => {
  it("index, reconcile and deliver on a timer, survive a failing job, and stop cleanly", async () => {
    const db = tempStore();
    const chain = new FakeChain();
    const errors: string[] = [];
    const bank = buildBank({ ...testConfig(db.path), indexerPollMs: 10 }, { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, log: (m) => errors.push(m) });
    const original = chain.getBlockNumber.bind(chain);
    let calls = 0;
    chain.getBlockNumber = async () => {
      calls++;
      if (calls === 1) throw new Error("rpc hiccup");
      return original();
    };
    chain.createPlan({ signer: keys.agentA.address, cap: 1n });
    chain.mine(2);
    bank.startLoops();
    await new Promise((r) => setTimeout(r, 120));
    await bank.stop();
    expect(errors).toContain("index failed");
    expect(db.store.getCursor(chain.chainId)).toBeGreaterThan(0);
    db.cleanup();
  });

  it("keeps every log read within the configured block range", async () => {
    const db = tempStore();
    const chain = new FakeChain();
    const bank = buildBank({ ...testConfig(db.path), indexerMaxRange: 3 }, { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, log: () => undefined });
    const spans: bigint[] = [];
    const getLogs = chain.getLogs.bind(chain);
    chain.getLogs = async (from, to) => {
      spans.push(to - from + 1n);
      return getLogs(from, to);
    };
    chain.mine(10);
    await bank.runOnce();
    await bank.stop();
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.every((s) => s <= 3n)).toBe(true);
    // One run reads range after range until it reaches the head, rather than one range per poll.
    expect(db.store.getCursor(chain.chainId)).toBe(Number(await chain.getBlockNumber()) + 1);
    db.cleanup();
  });
});
