import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildBank, type Bank } from "../src/bank.js";
import { FakeChain, FakeMarket, tempStore, testConfig, type TempStore } from "./fakes.js";

const BASE = "http://bank.test";
const PAGE = "<!doctype html><title>Agent Bank</title>";
const SCRIPT = "console.info('dashboard')";

describe("bank serving the built dashboard", () => {
  let db: TempStore;
  let dist: string;
  let bank: Bank | undefined;

  const start = (dashboardDir: string | undefined): Bank => {
    const chain = new FakeChain();
    bank = buildBank({ ...testConfig(db.path), dashboardDir }, { chain, market: new FakeMarket(() => chain.now), store: db.store, nowSec: () => chain.now, log: () => undefined });
    return bank;
  };
  const get = (path: string) => {
    if (!bank) throw new Error("start the bank first");
    return bank.app.request(`${BASE}${path}`);
  };

  beforeEach(() => {
    db = tempStore();
    dist = mkdtempSync(join(tmpdir(), "agent-bank-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), PAGE);
    writeFileSync(join(dist, "assets", "index-AbC123.js"), SCRIPT);
  });
  afterEach(async () => {
    await bank?.stop();
    bank = undefined;
    db.cleanup();
    rmSync(dist, { recursive: true, force: true });
  });

  it("serves the dashboard page at the root, revalidated on every visit", async () => {
    start(dist);
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toBe(PAGE);
  });

  it("serves hashed build assets with a long immutable cache", async () => {
    start(dist);
    const res = await get("/assets/index-AbC123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await res.text()).toBe(SCRIPT);
  });

  it("caches other build files, such as the mascot media, for an hour", async () => {
    mkdirSync(join(dist, "agents"));
    writeFileSync(join(dist, "agents", "poster.jpg"), "jpg");
    start(dist);
    const res = await get("/agents/poster.jpg");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect((await get("/index.html")).headers.get("cache-control")).toBe("no-cache");
  });

  it("answers a client-side route such as the public agent page with the dashboard page", async () => {
    start(dist);
    const res = await get("/agents/alice");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(PAGE);
  });

  it("keeps API routes and API errors as JSON", async () => {
    start(dist);
    const health = await get("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true });
    const unknown = await get("/v1/no-such-route");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: { code: "not_found", message: "No such route." } });
  });

  it("returns 404 for a missing file instead of the page, and never serves outside the build folder", async () => {
    start(dist);
    writeFileSync(join(dist, "..", "secret.txt"), "nope");
    try {
      expect((await get("/assets/missing.js")).status).toBe(404);
      const traversal = await get("/..%2Fsecret.txt");
      expect(traversal.status).toBe(404);
      expect(await traversal.text()).not.toContain("nope");
    } finally {
      rmSync(join(dist, "..", "secret.txt"), { force: true });
    }
  });

  it("serves no page when no dashboard folder is configured", async () => {
    start(undefined);
    const res = await get("/");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });

  it("refuses to start when the dashboard folder has no built page", () => {
    rmSync(join(dist, "index.html"));
    expect(() => start(dist)).toThrow(/index\.html/);
  });
});
