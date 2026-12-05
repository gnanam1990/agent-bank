import {
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddress,
  keccak256,
  recoverTypedDataAddress,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { z } from "zod";

/** EIP-712 domain name and version of StockAllowancePlans. */
export const PLANS_EIP712_NAME = "AgentBankStockAllowance";
export const PLANS_EIP712_VERSION = "1";

/** One plan period: a half-open week starting at the plan's immutable anchor. */
export const PERIOD_SECONDS = 604_800;

/** Mirrors StockAllowancePlans.SpendRequest field for field. */
export const SPEND_REQUEST_TYPES = {
  SpendRequest: [
    { name: "planId", type: "uint256" },
    { name: "version", type: "uint32" },
    { name: "stock", type: "address" },
    { name: "amount", type: "uint160" },
    { name: "period", type: "uint64" },
    { name: "recipient", type: "address" },
    { name: "expiry", type: "uint48" },
    { name: "requestId", type: "bytes32" },
  ],
} as const;

export const SPEND_REQUEST_TYPE_STRING = `SpendRequest(${SPEND_REQUEST_TYPES.SpendRequest.map((f) => `${f.type} ${f.name}`).join(",")})`;

export interface Deployment {
  readonly chainId: number;
  readonly plansContract: Address;
}

export interface SpendRequest {
  readonly planId: bigint;
  readonly version: number;
  readonly stock: Address;
  readonly amount: bigint;
  readonly period: bigint;
  readonly recipient: Address;
  readonly expiry: number;
  readonly requestId: Hex;
}

/** JSON form: integers that can exceed 2^53 travel as decimal strings. */
export interface SpendRequestWire {
  readonly planId: string;
  readonly version: number;
  readonly stock: Address;
  readonly amount: string;
  readonly period: string;
  readonly recipient: Address;
  readonly expiry: number;
  readonly requestId: Hex;
}

function domain(d: Deployment) {
  return {
    name: PLANS_EIP712_NAME,
    version: PLANS_EIP712_VERSION,
    chainId: d.chainId,
    verifyingContract: d.plansContract,
  } as const;
}

function message(req: SpendRequest) {
  return {
    planId: req.planId,
    version: req.version,
    stock: req.stock,
    amount: req.amount,
    period: req.period,
    recipient: req.recipient,
    expiry: req.expiry,
    requestId: req.requestId,
  };
}

/** The digest the contract's hashRequest() returns for this request. */
export function spendRequestDigest(d: Deployment, req: SpendRequest): Hex {
  return hashTypedData({ domain: domain(d), types: SPEND_REQUEST_TYPES, primaryType: "SpendRequest", message: message(req) });
}

export async function signSpendRequest(agent: LocalAccount, d: Deployment, req: SpendRequest): Promise<Hex> {
  return agent.signTypedData({ domain: domain(d), types: SPEND_REQUEST_TYPES, primaryType: "SpendRequest", message: message(req) });
}

export async function recoverSpendRequestSigner(d: Deployment, req: SpendRequest, signature: Hex): Promise<Address> {
  return recoverTypedDataAddress({
    domain: domain(d),
    types: SPEND_REQUEST_TYPES,
    primaryType: "SpendRequest",
    message: message(req),
    signature,
  });
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,128}$/;

/** Idempotency keys are 8–128 characters of letters, digits and . _ : - */
export function assertIdempotencyKey(key: string): void {
  if (!IDEMPOTENCY_KEY.test(key)) {
    throw new RangeError("idempotency key must be 8-128 characters of letters, digits, '.', '_', ':' or '-'");
  }
}

/**
 * The on-chain request ID for a plan and idempotency key. Every retry with the same key yields the same ID,
 * so the contract's requestUsed marker stops a second debit even if two clients race.
 */
export function requestIdFor(planId: bigint, idempotencyKey: string): Hex {
  assertIdempotencyKey(idempotencyKey);
  return keccak256(
    encodeAbiParameters([{ type: "string" }, { type: "uint256" }, { type: "string" }], ["agent-bank.request.v1", planId, idempotencyKey]),
  );
}

export function periodAt(anchor: number, timestamp: number): bigint {
  if (timestamp < anchor) throw new RangeError("timestamp is before the plan anchor");
  return BigInt(Math.floor((timestamp - anchor) / PERIOD_SECONDS));
}

/** Unix-second bounds [start, end) of a period. `end` is when the allowance resets. */
export function periodBounds(anchor: number, period: bigint): { start: number; end: number } {
  const start = anchor + Number(period) * PERIOD_SECONDS;
  return { start, end: start + PERIOD_SECONDS };
}

const uintString = z.string().regex(/^(0|[1-9][0-9]*)$/, "expected a non-negative integer string");
const address = z.string().refine((v) => isAddress(v, { strict: false }), "expected an address").transform((v) => getAddress(v));
const bytes32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "expected 32 bytes of hex").transform((v) => v.toLowerCase() as Hex);
const uint32 = z.number().int().min(0).max(0xffff_ffff);
const uint48 = z.number().int().min(0).max(2 ** 48 - 1);

export const spendRequestWireSchema = z.object({
  planId: uintString,
  version: uint32,
  stock: address,
  amount: uintString,
  period: uintString,
  recipient: address,
  expiry: uint48,
  requestId: bytes32,
});

export function spendRequestToWire(req: SpendRequest): SpendRequestWire {
  return {
    planId: req.planId.toString(),
    version: req.version,
    stock: req.stock,
    amount: req.amount.toString(),
    period: req.period.toString(),
    recipient: req.recipient,
    expiry: req.expiry,
    requestId: req.requestId,
  };
}

export function spendRequestFromWire(input: unknown): SpendRequest {
  const w = spendRequestWireSchema.parse(input);
  return {
    planId: BigInt(w.planId),
    version: w.version,
    stock: w.stock,
    amount: BigInt(w.amount),
    period: BigInt(w.period),
    recipient: w.recipient,
    expiry: w.expiry,
    requestId: w.requestId,
  };
}
