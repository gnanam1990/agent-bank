import { lookup as dnsLookup, promises as dns, type LookupAddress, type LookupOptions } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { HttpError } from "./errors.js";

/**
 * Webhook targets are owner-supplied URLs the bank POSTs to. This module keeps those POSTs on the public internet:
 * the host is resolved and every address checked at registration, and at delivery the connection is made only to
 * an address that passed the same check in the lookup used to connect (so DNS rebinding cannot swap it).
 */

export class NonPublicHostError extends HttpError {
  constructor(message: string) {
    super(400, "invalid_url", message);
  }
}

export type LookupAll = (host: string) => Promise<readonly { address: string; family: number }[]>;

/** IANA special-purpose and non-unicast ranges (RFC 6890 and successors), IPv4 and IPv6. */
const NON_PUBLIC = new BlockList();
const V4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6: readonly (readonly [string, number])[] = [
  // IPv4-mapped addresses (::ffff:a.b.c.d) are matched against the IPv4 rules by BlockList itself; a ::ffff:0:0/96
  // or ::/96 rule here would also match every plain IPv4 address.
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
];
for (const [net, prefix] of V4) NON_PUBLIC.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of V6) NON_PUBLIC.addSubnet(net, prefix, "ipv6");

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|home\.arpa)$/;
const BAD_GATEWAY = 502;

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return false;
  return !NON_PUBLIC.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** Lower-case, without IPv6 brackets or the trailing dots that make "localhost." a different string. */
export function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
}

/** Throws for private-use names and non-public IP literals; returns the normalized host. Does not resolve DNS. */
export function assertPublicName(hostname: string): string {
  const host = normalizeHost(hostname);
  if (host === "" || PRIVATE_NAME.test(host)) throw new NonPublicHostError("url must be a public host");
  if (isIP(host) !== 0 && !isPublicAddress(host)) throw new NonPublicHostError("url must be a public host");
  return host;
}

const systemLookupAll: LookupAll = (host) => dns.lookup(host, { all: true, verbatim: true });

/** assertPublicName, then resolve the host: every address it resolves to must be public. */
export async function assertPublicHost(hostname: string, lookupAll: LookupAll = systemLookupAll): Promise<void> {
  const host = assertPublicName(hostname);
  if (isIP(host) !== 0) return;
  let addresses: readonly { address: string }[];
  try {
    addresses = await lookupAll(host);
  } catch {
    throw new NonPublicHostError("url host does not resolve");
  }
  if (addresses.length === 0) throw new NonPublicHostError("url host does not resolve");
  if (!addresses.every((a) => isPublicAddress(a.address))) throw new NonPublicHostError("url must be a public host (it resolves to a non-public address)");
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A net/https `lookup` that resolves normally but fails the connection if any answer is not public. */
export function publicOnlyLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const first = addresses[0];
    if (!first || !addresses.every((a) => isPublicAddress(a.address))) {
      const refused: NodeJS.ErrnoException = Object.assign(new Error(`webhook host ${hostname} resolves to a non-public address`), { code: "ENONPUBLIC" });
      return callback(refused, "");
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
}

/**
 * The default webhook transport: https only, public hosts only, no redirects, connection pinned through
 * publicOnlyLookup. Returns a body-less Response carrying the status, which is all delivery reads.
 */
export const publicOnlyFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== "https:") throw new NonPublicHostError("webhook delivery requires https");
  assertPublicName(url.hostname); // IP literals never reach the lookup, so they are checked here
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  return new Promise<Response>((resolve, reject) => {
    const req = httpsRequest(url, { method: init?.method ?? "POST", headers, lookup: publicOnlyLookup, ...(init?.signal ? { signal: init.signal } : {}) }, (res) => {
      const code = res.statusCode ?? BAD_GATEWAY;
      res.resume();
      res.on("end", () => resolve(new Response(null, { status: code >= 200 && code <= 599 ? code : BAD_GATEWAY })));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(typeof init?.body === "string" ? init.body : undefined);
  });
};
