import { randomBytes, randomUUID } from "node:crypto";
import { spendRequestFromWire, spendRequestWireSchema, type PlanView, type Statement } from "@agent-bank/sdk";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { getAddress, type Address } from "viem";
import { z } from "zod";
import type { Auth, Principal } from "./auth.js";
import type { PlansChain } from "./chain/ports.js";
import { dashboardHandler } from "./dashboard.js";
import type { Store } from "./db/store.js";
import { HttpError } from "./errors.js";
import { assertPublicHost, assertPublicName, type LookupAll } from "./netguard.js";
import type { OwnerService } from "./owner.js";
import type { RequestService } from "./requests.js";
import { mandateEventView, planView, receiptView, requestView, type ViewContext } from "./views.js";

export interface ApiDeps {
  readonly store: Store;
  readonly chain: PlansChain;
  readonly auth: Auth;
  readonly owner: OwnerService;
  readonly requests: RequestService;
  readonly view: ViewContext;
  readonly dashboardOrigin: string;
  readonly nowSec: () => number;
  /** Development only: allow http:// and private-network webhook URLs. */
  readonly allowInsecureWebhooks: boolean;
  /** DNS used to vet webhook hosts at registration; the system resolver by default. */
  readonly lookupHost?: LookupAll;
  readonly rateLimitPerMinute?: number;
  readonly log?: (message: string, err?: unknown) => void;
  /** Built dashboard to serve on the bank's own origin; omitted serves the API only. */
  readonly dashboardDir?: string;
}

type Env = { Variables: { principal: Principal | undefined } };
type OwnerPrincipal = Extract<Principal, { kind: "owner" }>;
type AgentPrincipal = Extract<Principal, { kind: "agent" }>;

const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_RATE_LIMIT = 240;
const MANDATE_EVENTS = ["PlanCreated", "AgentReplaced", "PlanRevoked"] as const;

const addressString = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const uintString = z.string().regex(/^[0-9]{1,78}$/);
const fromField = { from: addressString.optional() };

const schemas = {
  challenge: z.object({ account: addressString, eoa: addressString }),
  verify: z.object({ nonce: z.string().regex(/^[0-9a-f]{32}$/), signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) }),
  agent: z.object({ handle: z.string().max(64), displayName: z.string().max(200), signer: addressString, photoUrl: z.string().max(600).nullable().optional() }),
  wallet: z.object({ from: addressString, nonce: uintString.optional() }),
  plan: z.object({
    ...fromField,
    agentHandle: z.string().max(64),
    weeklyCap: uintString,
    payee: addressString.optional(),
    startsAt: z.number().int().positive().optional(),
    durationDays: z.number().int().optional(),
  }),
  handover: z.object({ ...fromField, newAgentHandle: z.string().max(64) }),
  revoke: z.object({ ...fromField }),
  submitted: z.object({ txHash: z.string() }),
  spend: z.object({
    request: spendRequestWireSchema,
    signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/),
    idempotencyKey: z.string().max(128),
    purpose: z.string().max(200).nullable().optional(),
    marketData: z.enum(["live", "fixture:stale"]).default("live"),
  }),
  webhook: z.object({ url: z.string().max(500) }),
};

function errorBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

async function readBody<T>(c: Context<Env>, schema: z.ZodType<T>): Promise<T> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "The body must be JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, "invalid_body", issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "invalid body");
  }
  return parsed.data;
}

function owner(c: Context<Env>): OwnerPrincipal {
  const p = c.get("principal");
  if (!p) throw new HttpError(401, "unauthorized", "Sign in or send an API key.");
  if (p.kind !== "owner") throw new HttpError(403, "owner_only", "Only the plan owner can do this.");
  return p;
}

function agent(c: Context<Env>): AgentPrincipal {
  const p = c.get("principal");
  if (!p) throw new HttpError(401, "unauthorized", "Send the agent's API key.");
  if (p.kind !== "agent") throw new HttpError(403, "agent_only", "Only an agent key can submit spend requests.");
  return p;
}

function anyPrincipal(c: Context<Env>): Principal {
  const p = c.get("principal");
  if (!p) throw new HttpError(401, "unauthorized", "Sign in or send an API key.");
  return p;
}

function planIdParam(c: Context<Env>): bigint {
  const raw = c.req.param("id") ?? "";
  if (!/^[1-9][0-9]{0,77}$/.test(raw)) throw new HttpError(400, "invalid_plan_id", "plan ID must be a positive integer");
  return BigInt(raw);
}

function signingKey(p: OwnerPrincipal, from: string | undefined): string {
  const key = from ?? p.eoa;
  if (!key) throw new HttpError(400, "from_required", "from (the owner's signing key) is required with an owner API key.");
  return key;
}

/** Webhook targets are owner-supplied URLs the bank will POST to, so private networks are refused outside dev. */
export function validateWebhookUrl(raw: string, allowInsecure: boolean): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "invalid_url", "url must be an absolute URL");
  }
  if (allowInsecure) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new HttpError(400, "invalid_url", "url must be http(s)");
    return url.toString();
  }
  if (url.protocol !== "https:") throw new HttpError(400, "invalid_url", "url must use https");
  if (url.username || url.password) throw new HttpError(400, "invalid_url", "url must not carry credentials");
  assertPublicName(url.hostname);
  return url.toString();
}

/** Fixed one-minute window per API token or client address. In-memory: one bank process serves the demo. */
function rateLimiter(limit: number, nowSec: () => number): (key: string) => boolean {
  const windows = new Map<string, { start: number; count: number }>();
  return (key) => {
    const now = nowSec();
    const current = windows.get(key);
    if (!current || now - current.start >= 60) {
      if (windows.size > 10_000) windows.clear();
      windows.set(key, { start: now, count: 1 });
      return true;
    }
    windows.set(key, { start: current.start, count: current.count + 1 });
    return current.count + 1 <= limit;
  };
}

export function createApi(deps: ApiDeps): Hono<Env> {
  const { store, chain, auth, view } = deps;
  const app = new Hono<Env>();
  const allow = rateLimiter(deps.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT, deps.nowSec);

  app.use("*", secureHeaders());
  // Page and asset loads are served before CORS and the rate limiter: they are same-origin and carry no principal.
  if (deps.dashboardDir !== undefined) app.use("*", dashboardHandler(deps.dashboardDir));
  app.use(
    "*",
    cors({
      origin: deps.dashboardOrigin,
      allowHeaders: ["authorization", "content-type", "idempotency-key"],
      allowMethods: ["GET", "POST", "OPTIONS"],
      maxAge: 600,
    }),
  );
  app.use("*", bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json(errorBody("body_too_large", "The body is too large."), 413) }));
  app.use("*", async (c, next) => {
    const header = c.req.header("authorization");
    const key = header ?? `addr:${c.req.header("x-real-ip") ?? "local"}`;
    if (!allow(key)) return c.json(errorBody("rate_limited", "Too many requests; slow down."), 429);
    c.set("principal", auth.authenticate(header));
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(errorBody(err.code, err.message), err.status as ContentfulStatusCode);
    deps.log?.("unhandled API error", err);
    return c.json(errorBody("internal", "Internal error."), 500);
  });
  app.notFound((c) => c.json(errorBody("not_found", "No such route."), 404));

  /** Every signer a plan has had, from its canonical PlanCreated and AgentReplaced logs (lowercase). */
  const signersOf = (planId: bigint): Set<string> => {
    const events = store.listEvents({ planIds: [planId.toString()], names: ["PlanCreated", "AgentReplaced"] }).filter((e) => e.superseded === 0);
    const signers = events.flatMap((e) => {
      const a = JSON.parse(e.args) as { signer?: string; oldSigner?: string; newSigner?: string };
      return [a.signer, a.oldSigner, a.newSigner].filter((s): s is string => typeof s === "string");
    });
    return new Set(signers.map((s) => s.toLowerCase()));
  };

  /**
   * An owner reads any plan of theirs. An agent reads only plans it is or was the agent of: a former agent keeps
   * read access so its SDK can still sign and be told why it is refused, but never sees plans it was not given.
   */
  const readVisiblePlan = async (planId: bigint, p: Principal): Promise<PlanView> => {
    const snap = await chain.readPlan(planId);
    const ownsIt = snap !== undefined && getAddress(snap.plan.owner) === p.owner;
    const assigned =
      p.kind === "owner" ||
      (snap !== undefined && (getAddress(snap.plan.signer) === getAddress(p.signer) || signersOf(planId).has(p.signer.toLowerCase())));
    if (!snap || !ownsIt || !assigned) throw new HttpError(404, "plan_not_found", "No plan with this ID is visible to this caller.");
    return planView(view, planId, snap, deps.nowSec());
  };

  // ------------------------------------------------------------------ public

  app.get("/health", (c) => c.json({ ok: true, chainId: chain.chainId, plansContract: chain.plansAddress }));
  app.get("/v1/public/agents/:handle", (c) => c.json(deps.owner.publicProfile(c.req.param("handle"))));
  app.post("/v1/auth/challenge", async (c) => {
    const body = await readBody(c, schemas.challenge);
    return c.json(auth.challenge(body.account, body.eoa));
  });
  app.post("/v1/auth/verify", async (c) => {
    const body = await readBody(c, schemas.verify);
    return c.json(await auth.verify(body.nonce, body.signature as `0x${string}`));
  });
  app.post("/v1/wallets/prepare", async (c) => {
    const body = await readBody(c, schemas.wallet);
    const result = await deps.owner.prepareWallet(body.from, BigInt(body.nonce ?? "0"));
    return c.json(result);
  });

  // ------------------------------------------------------------------ owner

  app.get("/v1/me", (c) => {
    const p = anyPrincipal(c);
    return c.json(p.kind === "owner" ? { kind: "owner", owner: p.owner, eoa: p.eoa ?? null } : { kind: "agent", owner: p.owner, agentId: p.agentId, signer: p.signer });
  });
  app.post("/v1/agents", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.agent);
    const { agent: a, apiKey } = deps.owner.registerAgent(p.owner, body);
    const agentView = { id: a.id, handle: a.handle, displayName: a.display_name, signer: a.signer, photoUrl: a.photo_url, createdAt: a.created_at };
    return c.json({ agent: agentView, apiKey: apiKey.token, apiKeyId: apiKey.id }, 201);
  });
  app.get("/v1/agents", (c) => {
    const p = owner(c);
    const agents = store.listAgents(p.owner).map((a) => ({ id: a.id, handle: a.handle, displayName: a.display_name, signer: a.signer, photoUrl: a.photo_url, createdAt: a.created_at }));
    return c.json({ agents });
  });
  app.get("/v1/plans", async (c) => {
    const p = owner(c);
    return c.json({ plans: await ownerPlans(p.owner) });
  });
  app.post("/v1/plans/prepare", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.plan);
    const input = {
      from: signingKey(p, body.from),
      agentHandle: body.agentHandle,
      weeklyCap: BigInt(body.weeklyCap),
      ...(body.payee ? { payee: body.payee } : {}),
      ...(body.startsAt ? { startsAt: body.startsAt } : {}),
      ...(body.durationDays ? { durationDays: body.durationDays } : {}),
    };
    return c.json(await deps.owner.preparePlan(p.owner, input));
  });
  app.post("/v1/plans/:id/handover", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.handover);
    return c.json(await deps.owner.prepareHandover(p.owner, planIdParam(c), { from: signingKey(p, body.from), agentHandle: body.newAgentHandle }));
  });
  app.post("/v1/plans/:id/revoke", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.revoke);
    return c.json(await deps.owner.prepareRevoke(p.owner, planIdParam(c), { from: signingKey(p, body.from) }));
  });
  app.post("/v1/actions/:id/submitted", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.submitted);
    return c.json(deps.owner.markSubmitted(p.owner, c.req.param("id"), body.txHash));
  });
  app.post("/v1/actions/:id/cancel", (c) => c.json(deps.owner.cancel(owner(c).owner, c.req.param("id"))));
  app.get("/v1/statement", async (c) => c.json(await statement(owner(c).owner)));

  app.get("/v1/webhooks", (c) => {
    const p = owner(c);
    const endpoints = store.listWebhookEndpoints(p.owner).map((e) => ({ id: e.id, url: e.url, kid: e.kid, previousKid: e.previous_kid, createdAt: e.created_at }));
    return c.json({ endpoints });
  });
  app.post("/v1/webhooks", async (c) => {
    const p = owner(c);
    const body = await readBody(c, schemas.webhook);
    const url = validateWebhookUrl(body.url, deps.allowInsecureWebhooks);
    if (!deps.allowInsecureWebhooks) await assertPublicHost(new URL(url).hostname, deps.lookupHost);
    const row = { id: `whe_${randomUUID()}`, owner: p.owner, url, kid: newKid(), secret: newSecret(), previous_kid: null, previous_secret: null, active: 1, created_at: deps.nowSec() };
    store.insertWebhookEndpoint(row);
    return c.json({ id: row.id, url, kid: row.kid, secret: row.secret, createdAt: row.created_at }, 201);
  });
  app.post("/v1/webhooks/:id/rotate", (c) => {
    const p = owner(c);
    const endpoint = store.findWebhookEndpoint(c.req.param("id"));
    if (!endpoint || endpoint.owner !== p.owner) throw new HttpError(404, "webhook_not_found", "No such webhook endpoint.");
    const kid = newKid();
    const secret = newSecret();
    store.rotateWebhookSecret(endpoint.id, kid, secret);
    return c.json({ id: endpoint.id, kid, secret, previousKid: endpoint.kid });
  });
  app.get("/v1/events", (c) => {
    const p = owner(c);
    return c.json({ events: store.listOutbox(p.owner).map((r) => JSON.parse(r.body) as unknown) });
  });

  // ------------------------------------------------------------------ owner or agent

  app.get("/v1/plans/:id", async (c) => c.json(await readVisiblePlan(planIdParam(c), anyPrincipal(c))));
  app.get("/v1/plans/:id/receipts", async (c) => {
    const planId = planIdParam(c);
    await readVisiblePlan(planId, anyPrincipal(c));
    const receipts = store.listEvents({ planIds: [planId.toString()], names: ["Spent"] }).map((e) => receiptView(view, e));
    return c.json({ receipts });
  });
  app.get("/v1/requests/:id", (c) => {
    const p = anyPrincipal(c);
    const row = store.findRequestById(c.req.param("id"));
    const visible = row && row.owner === p.owner && (p.kind === "owner" || row.agent_id === p.agentId);
    if (!row || !visible) throw new HttpError(404, "request_not_found", "No such request.");
    return c.json(requestView(view, row));
  });

  // ------------------------------------------------------------------ agent

  app.post("/v1/requests", async (c) => {
    const p = agent(c);
    const body = await readBody(c, schemas.spend);
    const headerKey = c.req.header("idempotency-key");
    if (headerKey !== undefined && headerKey !== body.idempotencyKey) {
      throw new HttpError(400, "idempotency_key_mismatch", "The Idempotency-Key header must match the body's idempotencyKey.");
    }
    const { row, created } = await deps.requests.submit(p, {
      request: spendRequestFromWire(body.request),
      signature: body.signature as `0x${string}`,
      idempotencyKey: body.idempotencyKey,
      purpose: body.purpose ?? null,
      marketData: body.marketData,
    });
    return c.json(requestView(view, row), created ? 201 : 200);
  });

  async function ownerPlans(ownerAddress: Address): Promise<PlanView[]> {
    const plans: PlanView[] = [];
    for (const id of store.listOwnerPlanIds(ownerAddress)) {
      const snap = await chain.readPlan(BigInt(id));
      // The stored PlanCreated is a hint; the contract's current owner decides what this owner may see.
      if (snap && getAddress(snap.plan.owner) === ownerAddress) plans.push(planView(view, BigInt(id), snap, deps.nowSec()));
    }
    return plans;
  }

  async function statement(ownerAddress: Address): Promise<Statement> {
    const planIds = store.listOwnerPlanIds(ownerAddress);
    return {
      owner: ownerAddress,
      plans: await ownerPlans(ownerAddress),
      requests: store.listRequests({ owner: ownerAddress }).map((r) => requestView(view, r)),
      receipts: store.listEvents({ planIds, names: ["Spent"] }).map((e) => receiptView(view, e)),
      mandateEvents: store.listEvents({ planIds, names: [...MANDATE_EVENTS] }).map((e) => mandateEventView(view, e)),
    };
  }

  return app;
}

function newKid(): string {
  return `k_${randomBytes(4).toString("hex")}`;
}

function newSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}
