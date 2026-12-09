import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { MiddlewareHandler } from "hono";

/** Vite fingerprints everything under /assets/, so those files never change under the same name. */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** The page itself names the current asset files, so browsers revalidate it on every visit. */
const REVALIDATE = "no-cache";
/** Other build files (mascot media, icons) keep their names across builds; serveStatic answers no conditional GETs. */
const SHORT = "public, max-age=3600";
const SHELL = "index.html";

/** The bank's own routes; the dashboard never answers for these, so API errors stay JSON. */
function isApiPath(path: string): boolean {
  return path === "/health" || path === "/v1" || path.startsWith("/v1/");
}

/** A client-side route such as /agents/alice: no file extension in its last segment. */
function isPageRoute(path: string): boolean {
  const last = path.slice(path.lastIndexOf("/") + 1);
  return !last.includes(".");
}

/**
 * Serves the built dashboard (apps/web/dist) from the bank's own origin. Files are served as they are, a page route
 * gets index.html so the dashboard can route on the client, and API paths fall through to the API.
 * Throws at start-up when the folder holds no built page, so a missing build fails the deploy instead of every visit.
 */
export function dashboardHandler(root: string): MiddlewareHandler {
  if (!existsSync(join(root, SHELL))) {
    throw new Error(`DASHBOARD_DIR ${root} has no ${SHELL}: build the dashboard first (npm run build -w @agent-bank/web)`);
  }
  const files = serveStatic({ root });
  const shell = serveStatic({ root, path: SHELL });
  return async (c, next) => {
    if (isApiPath(c.req.path)) return next();
    // serveStatic builds its Response before any hook runs, so the cache policy is set on the Response it returns.
    // When it falls through it returns whatever the rest of the chain returned (not a Response), which is left as is.
    const file = await files(c, async () => {
      if (!isPageRoute(c.req.path)) return next();
      const page = await shell(c, next);
      if (page instanceof Response) c.res = withCache(page, REVALIDATE);
    });
    if (!(file instanceof Response)) return;
    return withCache(file, cachePolicy(c.req.path));
  };
}

function cachePolicy(path: string): string {
  if (path.startsWith("/assets/")) return IMMUTABLE;
  if (path.endsWith("/") || path.endsWith(".html")) return REVALIDATE;
  return SHORT;
}

function withCache(res: Response, policy: string): Response {
  res.headers.set("Cache-Control", policy);
  return res;
}
