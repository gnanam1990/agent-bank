// Two screens, chosen from location.pathname: the public agent page at /agents/:handle, otherwise the owner app.

export type Route = { readonly kind: "agent"; readonly handle: string } | { readonly kind: "owner" };

const AGENT_PATH = /^\/agents\/([^/]+)\/?$/;
const HANDLE = /^[a-z0-9-]{1,64}$/;

export function parseRoute(pathname: string): Route {
  const match = AGENT_PATH.exec(pathname);
  if (!match?.[1]) return { kind: "owner" };
  let handle: string;
  try {
    handle = decodeURIComponent(match[1]).toLowerCase();
  } catch {
    return { kind: "owner" };
  }
  return HANDLE.test(handle) ? { kind: "agent", handle } : { kind: "owner" };
}

export function agentPath(handle: string): string {
  return `/agents/${encodeURIComponent(handle)}`;
}
