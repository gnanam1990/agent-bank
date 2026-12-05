import { describe, expect, it } from "vitest";
import { getAddress, keccak256, toHex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  PERIOD_SECONDS,
  SPEND_REQUEST_TYPE_STRING,
  assertIdempotencyKey,
  periodAt,
  periodBounds,
  recoverSpendRequestSigner,
  requestIdFor,
  signSpendRequest,
  spendRequestFromWire,
  spendRequestToWire,
  type SpendRequest,
} from "../src/protocol.js";

const deployment = { chainId: 84532, plansContract: "0x00000000000000000000000000000000a9e7b44c" as Address };
const agent = privateKeyToAccount("0x00000000000000000000000000000000000000000000000000000000000000a1");

function request(overrides: Partial<SpendRequest> = {}): SpendRequest {
  return {
    planId: 1n,
    version: 1,
    stock: "0xb2000000000000000000001e800a7f5189430cD0",
    amount: 12_000_000n,
    period: 0n,
    recipient: getAddress("0x00000000000000000000000000000000000000fe"),
    expiry: 1_800_000_000,
    requestId: requestIdFor(1n, "demo-a-12"),
    ...overrides,
  };
}

describe("spend request protocol", () => {
  it("uses the contract's exact EIP-712 type string", () => {
    // Copied from StockAllowancePlans.SPEND_REQUEST_TYPEHASH.
    const contractType =
      "SpendRequest(uint256 planId,uint32 version,address stock,uint160 amount,uint64 period,address recipient,uint48 expiry,bytes32 requestId)";
    expect(SPEND_REQUEST_TYPE_STRING).toBe(contractType);
    expect(keccak256(toHex(SPEND_REQUEST_TYPE_STRING))).toBe(keccak256(toHex(contractType)));
  });

  it("signs a request the agent's address recovers from", async () => {
    const req = request();
    const signature = await signSpendRequest(agent, deployment, req);
    expect(await recoverSpendRequestSigner(deployment, req, signature)).toBe(agent.address);
  });

  it("binds the signature to every field and to the deployment", async () => {
    const req = request();
    const signature = await signSpendRequest(agent, deployment, req);
    expect(await recoverSpendRequestSigner(deployment, { ...req, amount: 10_000_000n }, signature)).not.toBe(agent.address);
    expect(await recoverSpendRequestSigner(deployment, { ...req, version: 2 }, signature)).not.toBe(agent.address);
    expect(await recoverSpendRequestSigner({ ...deployment, chainId: 8453 }, req, signature)).not.toBe(agent.address);
  });

  it("derives a stable request ID from plan and idempotency key", () => {
    expect(requestIdFor(1n, "k-00000001")).toBe(requestIdFor(1n, "k-00000001"));
    expect(requestIdFor(1n, "k-00000001")).not.toBe(requestIdFor(2n, "k-00000001"));
    expect(requestIdFor(1n, "k-00000001")).not.toBe(requestIdFor(1n, "k-00000002"));
    expect(requestIdFor(1n, "k-00000001")).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("accepts only bounded, printable idempotency keys", () => {
    expect(() => assertIdempotencyKey("demo-a-12")).not.toThrow();
    expect(() => assertIdempotencyKey("short")).toThrow(/idempotency key/);
    expect(() => assertIdempotencyKey("x".repeat(129))).toThrow(/idempotency key/);
    expect(() => assertIdempotencyKey("has space 123")).toThrow(/idempotency key/);
  });

  it("computes half-open weekly periods from the anchor", () => {
    const anchor = 1_796_000_000;
    expect(periodAt(anchor, anchor)).toBe(0n);
    expect(periodAt(anchor, anchor + PERIOD_SECONDS - 1)).toBe(0n);
    expect(periodAt(anchor, anchor + PERIOD_SECONDS)).toBe(1n);
    expect(() => periodAt(anchor, anchor - 1)).toThrow(/before the plan anchor/);
    expect(periodBounds(anchor, 1n)).toEqual({ start: anchor + PERIOD_SECONDS, end: anchor + 2 * PERIOD_SECONDS });
  });

  it("round-trips the JSON wire form with decimal strings", () => {
    const req = request();
    const wire = spendRequestToWire(req);
    expect(wire.amount).toBe("12000000");
    expect(wire.planId).toBe("1");
    expect(spendRequestFromWire(JSON.parse(JSON.stringify(wire)))).toEqual(req);
  });

  it("rejects malformed wire requests", () => {
    const wire = spendRequestToWire(request());
    expect(() => spendRequestFromWire({ ...wire, amount: "-1" })).toThrow();
    expect(() => spendRequestFromWire({ ...wire, stock: "0x123" })).toThrow();
    expect(() => spendRequestFromWire({ ...wire, requestId: "0x12" })).toThrow();
  });
});
