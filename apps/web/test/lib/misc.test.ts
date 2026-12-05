import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { addressUrl, resolveBaseUrl, txUrl } from "../../src/lib/config";
import { describeError, isNotFound } from "../../src/lib/errors";
import { buildPlanInput, EMPTY_PLAN_FORM } from "../../src/lib/planForm";
import { agentPath, parseRoute } from "../../src/lib/route";
import { WalletError } from "../../src/lib/wallet";
import { PAYEE } from "../fixtures";

describe("config", () => {
  it("resolves base URLs with a fallback and strips trailing slashes", () => {
    expect(resolveBaseUrl(undefined, "http://localhost:8787")).toBe("http://localhost:8787");
    expect(resolveBaseUrl("  ", "http://localhost:8787")).toBe("http://localhost:8787");
    expect(resolveBaseUrl("https://bank.example.com//", "x")).toBe("https://bank.example.com");
  });

  it("fails fast on invalid URLs", () => {
    expect(() => resolveBaseUrl("not a url", "x")).toThrow(/Invalid URL/);
    expect(() => resolveBaseUrl("ftp://bank.example.com", "x")).toThrow(/http\(s\)/);
  });

  it("builds explorer links", () => {
    expect(txUrl("https://sepolia.basescan.org", "0xab")).toBe("https://sepolia.basescan.org/tx/0xab");
    expect(addressUrl("https://sepolia.basescan.org", PAYEE)).toBe(`https://sepolia.basescan.org/address/${PAYEE}`);
  });
});

describe("route", () => {
  it("routes /agents/:handle to the public page", () => {
    expect(parseRoute("/agents/atlas")).toEqual({ kind: "agent", handle: "atlas" });
    expect(parseRoute("/agents/Atlas-2/")).toEqual({ kind: "agent", handle: "atlas-2" });
  });

  it("routes everything else to the owner app", () => {
    expect(parseRoute("/")).toEqual({ kind: "owner" });
    expect(parseRoute("/agents/")).toEqual({ kind: "owner" });
    expect(parseRoute("/agents/a b")).toEqual({ kind: "owner" });
    expect(parseRoute("/agents/%E0%A4%A")).toEqual({ kind: "owner" });
    expect(parseRoute("/agents/x/y")).toEqual({ kind: "owner" });
  });

  it("builds agent paths", () => {
    expect(agentPath("atlas")).toBe("/agents/atlas");
  });
});

describe("errors", () => {
  it("keeps the bank's message and code", () => {
    expect(describeError(new ApiError(409, "handle_taken", "That handle is already registered."))).toBe(
      "That handle is already registered. (handle_taken)",
    );
    expect(describeError(new ApiError(0, "network_error", "Could not reach the bank."))).toBe("Could not reach the bank.");
  });

  it("describes wallet and generic errors", () => {
    expect(describeError(new WalletError("rejected", "You rejected it."))).toBe("You rejected it.");
    expect(describeError(new Error("boom"))).toBe("boom");
    expect(describeError("weird")).toBe("Something went wrong. Try again.");
  });

  it("detects not-found API errors", () => {
    expect(isNotFound(new ApiError(404, "agent_not_found", "x"))).toBe(true);
    expect(isNotFound(new ApiError(400, "bad", "x"))).toBe(false);
    expect(isNotFound(new Error("x"))).toBe(false);
  });
});

describe("buildPlanInput", () => {
  const filled = { ...EMPTY_PLAN_FORM, agentHandle: "atlas", cap: "20" };

  it("builds the prepare body with the cap in base units", () => {
    expect(buildPlanInput(filled)).toEqual({ ok: true, input: { agentHandle: "atlas", weeklyCap: "20000000" } });
    expect(buildPlanInput({ ...filled, payee: ` ${PAYEE} `, durationDays: "30" })).toEqual({
      ok: true,
      input: { agentHandle: "atlas", weeklyCap: "20000000", payee: PAYEE, durationDays: 30 },
    });
  });

  it("explains each invalid field", () => {
    expect(buildPlanInput(EMPTY_PLAN_FORM)).toEqual({ ok: false, error: "Choose an agent." });
    expect(buildPlanInput({ ...filled, cap: "0" })).toEqual({ ok: false, error: "Weekly cap: Enter an amount greater than zero." });
    expect(buildPlanInput({ ...filled, payee: "0x12" })).toEqual({ ok: false, error: "Payee must be a 0x address." });
    expect(buildPlanInput({ ...filled, durationDays: "1.5" }).ok).toBe(false);
    expect(buildPlanInput({ ...filled, durationDays: "0" }).ok).toBe(false);
    expect(buildPlanInput({ ...filled, durationDays: "99999" }).ok).toBe(false);
  });
});
