import { describe, expect, it } from "vitest";
import { validateWebhookUrl } from "../src/api.js";
import { assertPublicHost, isPublicAddress, publicOnlyFetch, publicOnlyLookup, type LookupAll } from "../src/netguard.js";

const resolvesTo =
  (...addresses: string[]): LookupAll =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

describe("webhook network guard", () => {
  it("accepts only globally routable unicast addresses", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
    const nonPublic = [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "192.0.0.8",
      "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fd00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1",
      "::ffff:7f00:1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip",
    ];
    for (const ip of nonPublic) expect(isPublicAddress(ip), ip).toBe(false);
  });

  it("resolves the host and refuses it if any address is not public", async () => {
    await expect(assertPublicHost("hooks.example.com", resolvesTo("93.184.216.34"))).resolves.toBeUndefined();
    await expect(assertPublicHost("rebind.example.com", resolvesTo("93.184.216.34", "10.0.0.5"))).rejects.toThrow(/public/);
    await expect(assertPublicHost("metadata.nip.io", resolvesTo("169.254.169.254"))).rejects.toThrow(/public/);
    await expect(assertPublicHost("localhost.", resolvesTo("93.184.216.34"))).rejects.toThrow(/public/);
    await expect(assertPublicHost("svc.internal.", resolvesTo("93.184.216.34"))).rejects.toThrow(/public/);
    await expect(assertPublicHost("[::]", resolvesTo())).rejects.toThrow(/public/);
    await expect(assertPublicHost("empty.example.com", resolvesTo())).rejects.toThrow(/resolve/);
    const nxdomain: LookupAll = async () => Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));
    await expect(assertPublicHost("missing.example.com", nxdomain)).rejects.toThrow(/resolve/);
  });

  it("refuses trailing-dot, unspecified and carrier-grade NAT hosts in the URL check", () => {
    for (const url of ["https://localhost./hook", "https://[::]/hook", "https://100.64.1.1/hook", "https://[::ffff:10.0.0.1]/hook", "https://user:pw@hooks.example.com/"]) {
      expect(() => validateWebhookUrl(url, false), url).toThrow();
    }
  });

  it("pins the connection: the lookup used to connect refuses non-public answers", async () => {
    const viaLookup = (all: boolean) =>
      new Promise<unknown>((resolve, reject) =>
        publicOnlyLookup("localhost", { all }, (err: NodeJS.ErrnoException | null, address?: unknown) => (err ? reject(err) : resolve(address))),
      );
    await expect(viaLookup(false)).rejects.toThrow(/non-public/);
    await expect(viaLookup(true)).rejects.toThrow(/non-public/);
  });

  it("delivers only over https to public hosts", async () => {
    await expect(publicOnlyFetch("http://hooks.example.com/", { method: "POST" })).rejects.toThrow(/https/);
    await expect(publicOnlyFetch("https://127.0.0.1:9/", { method: "POST" })).rejects.toThrow(/public/);
    await expect(publicOnlyFetch("https://[::1]:9/", { method: "POST" })).rejects.toThrow(/public/);
  });
});
