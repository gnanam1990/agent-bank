import { z } from "zod";
import { isAddress, type Address } from "viem";
import { CATALOG_URL, NAV_FEEDS_URL } from "./constants.js";

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}

export interface CatalogToken {
  readonly token: Address;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly multiplier: number;
  readonly pausedFeatures: readonly number[];
  /** HTTP reference value for display only; the signed price always comes from the chain. */
  readonly navPrice?: number;
  readonly navPriceUpdatedAt?: string;
}

export interface NavFeed {
  readonly token: Address;
  readonly feed: Address;
}

export interface MappedStock extends CatalogToken {
  readonly feed: Address;
}

export type ResolveResult =
  | { readonly ok: true; readonly stock: MappedStock }
  | { readonly ok: false; readonly reason: "missing_mapping" | "not_in_catalog" | "feed_mismatch" };

const address = z.string().refine((v) => isAddress(v, { strict: false }), "not an address").transform((v) => v as Address);

// The API omits default-valued scalars and empty arrays; absence is kept as absence.
const tokenSchema = z.object({
  contract_address: address,
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().int().min(0).max(36),
  multiplier: z.number().positive().optional(),
  paused_features: z.array(z.number().int()).optional(),
  nav_price: z.number().optional(),
  nav_price_updated_at: z.string().datetime({ offset: true }).optional(),
});

const catalogPageSchema = z.object({
  tokens: z.array(tokenSchema).default([]),
  next_page_token: z.string().optional(),
});

const navFeedsSchema = z.object({
  nav_feeds: z.array(z.object({ contract_address: address, nav_feed_address: address })).default([]),
});

const REQUEST_TIMEOUT_MS = 10_000;

async function getJson(fetchFn: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { accept: "application/json" } });
  if (!res.ok) throw new CatalogError(`GET ${url} failed with HTTP ${res.status}`);
  return res.json();
}

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new CatalogError(`unexpected ${what} payload: ${result.error.message}`);
  return result.data;
}

function toCatalogToken(t: z.infer<typeof tokenSchema>): CatalogToken {
  return {
    token: t.contract_address,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    multiplier: t.multiplier ?? 1,
    pausedFeatures: t.paused_features ?? [],
    ...(t.nav_price !== undefined && t.nav_price > 0 ? { navPrice: t.nav_price } : {}),
    ...(t.nav_price_updated_at !== undefined ? { navPriceUpdatedAt: t.nav_price_updated_at } : {}),
  };
}

export async function fetchCatalog(
  fetchFn: typeof fetch = fetch,
  opts: { readonly maxPages?: number } = {},
): Promise<CatalogToken[]> {
  const maxPages = opts.maxPages ?? 10;
  const tokens: CatalogToken[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(CATALOG_URL);
    url.searchParams.set("page_size", "500");
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const body = parse(catalogPageSchema, await getJson(fetchFn, url.toString()), "catalog");
    tokens.push(...body.tokens.map(toCatalogToken));
    if (!body.next_page_token) return tokens;
    pageToken = body.next_page_token;
  }
  throw new CatalogError(`catalog still paginating after ${maxPages} pages`);
}

export async function fetchNavFeeds(fetchFn: typeof fetch = fetch): Promise<NavFeed[]> {
  const body = parse(navFeedsSchema, await getJson(fetchFn, NAV_FEEDS_URL), "nav-feeds");
  return body.nav_feeds.map((f) => ({ token: f.contract_address, feed: f.nav_feed_address }));
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Join the official catalog to its feed mapping by contract address. */
export function resolveMappedStock(input: {
  readonly catalog: readonly CatalogToken[];
  readonly feeds: readonly NavFeed[];
  readonly token: Address;
  readonly expectedFeed?: Address;
}): ResolveResult {
  const entry = input.catalog.find((t) => same(t.token, input.token));
  if (!entry) return { ok: false, reason: "not_in_catalog" };
  const mapping = input.feeds.find((f) => same(f.token, input.token));
  if (!mapping) return { ok: false, reason: "missing_mapping" };
  if (input.expectedFeed && !same(mapping.feed, input.expectedFeed)) return { ok: false, reason: "feed_mismatch" };
  return { ok: true, stock: { ...entry, feed: mapping.feed } };
}
