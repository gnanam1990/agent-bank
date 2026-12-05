import { hashTypedData, recoverTypedDataAddress, type Address, type Hex, type LocalAccount } from "viem";
import { BASE_MAINNET_CHAIN_ID, EIP712_NAME, EIP712_VERSION } from "./constants.js";
import type { FeedReading } from "./types.js";

/** What a signed observation is bound to on the Base Sepolia side. */
export interface ObservationBinding {
  readonly plansContract: Address;
  readonly chainId: number;
  readonly planId: bigint;
  readonly requestId: Hex;
  readonly version: number;
  /** The plan's stock; must equal the reading's token. */
  readonly asset: Address;
  /** The NAV feed pinned for that stock; must equal the reading's feed. */
  readonly feed: Address;
}

/** Mirrors StockAllowancePlans.Observation field for field. */
export interface Observation {
  readonly planId: bigint;
  readonly requestId: Hex;
  readonly version: number;
  readonly asset: Address;
  readonly sourceChainId: bigint;
  readonly feed: Address;
  readonly roundId: bigint;
  readonly price: bigint;
  readonly priceDecimals: number;
  readonly sourceTimestamp: number;
  readonly expiry: number;
}

export type RefusalCode = "not_live" | "wrong_source_chain" | "asset_mismatch" | "feed_mismatch" | "expired" | "invalid_ttl";

export class ObservationRefused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
  ) {
    super(message);
    this.name = "ObservationRefused";
  }
}

export const OBSERVATION_TYPES = {
  Observation: [
    { name: "planId", type: "uint256" },
    { name: "requestId", type: "bytes32" },
    { name: "version", type: "uint32" },
    { name: "asset", type: "address" },
    { name: "sourceChainId", type: "uint256" },
    { name: "feed", type: "address" },
    { name: "roundId", type: "uint80" },
    { name: "price", type: "int256" },
    { name: "priceDecimals", type: "uint8" },
    { name: "sourceTimestamp", type: "uint48" },
    { name: "expiry", type: "uint48" },
  ],
} as const;

export const OBSERVATION_TYPE_STRING = `Observation(${OBSERVATION_TYPES.Observation.map((f) => `${f.type} ${f.name}`).join(",")})`;

export interface BuildOptions {
  readonly nowSec: number;
  readonly ttlSec: number;
  /** The freshness limit; the signature never outlives sourceTimestamp + maxSourceAgeSec. */
  readonly maxSourceAgeSec: number;
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const isPositiveInt = (n: number): boolean => Number.isSafeInteger(n) && n > 0;

/** Build the observation to sign. Every check here holds even when callers bypass the pipeline. */
export function buildObservation(reading: FeedReading, binding: ObservationBinding, opts: BuildOptions): Observation {
  if (reading.source !== "live" || reading.fixtureLabel !== undefined) {
    throw new ObservationRefused("not_live", "only live readings can be signed");
  }
  if (reading.sourceChainId !== BASE_MAINNET_CHAIN_ID) {
    throw new ObservationRefused("wrong_source_chain", `source chain ${reading.sourceChainId} is not Base Mainnet`);
  }
  if (!sameAddress(reading.token, binding.asset)) {
    throw new ObservationRefused("asset_mismatch", `reading is for ${reading.token}, plan stock is ${binding.asset}`);
  }
  if (!sameAddress(reading.feed, binding.feed)) {
    throw new ObservationRefused("feed_mismatch", `reading feed ${reading.feed} is not the pinned feed ${binding.feed}`);
  }
  if (!isPositiveInt(opts.ttlSec) || !isPositiveInt(opts.maxSourceAgeSec) || !Number.isSafeInteger(opts.nowSec)) {
    throw new ObservationRefused("invalid_ttl", "ttl, freshness window and clock must be positive whole seconds");
  }
  const expiry = Math.min(opts.nowSec + opts.ttlSec, reading.sourceTimestamp + opts.maxSourceAgeSec);
  if (expiry <= opts.nowSec) {
    throw new ObservationRefused("expired", "freshness window has expired; nothing to sign");
  }
  return {
    planId: binding.planId,
    requestId: binding.requestId,
    version: binding.version,
    asset: binding.asset,
    sourceChainId: BigInt(reading.sourceChainId),
    feed: reading.feed,
    roundId: reading.roundId,
    price: reading.answer,
    priceDecimals: reading.priceDecimals,
    sourceTimestamp: reading.sourceTimestamp,
    expiry,
  };
}

function typedData(binding: ObservationBinding, obs: Observation) {
  return {
    domain: {
      name: EIP712_NAME,
      version: EIP712_VERSION,
      chainId: binding.chainId,
      verifyingContract: binding.plansContract,
    },
    types: OBSERVATION_TYPES,
    primaryType: "Observation",
    message: obs,
  } as const;
}

export function observationDigest(binding: ObservationBinding, obs: Observation): Hex {
  return hashTypedData(typedData(binding, obs));
}

export async function signObservation(signer: LocalAccount, binding: ObservationBinding, obs: Observation): Promise<Hex> {
  return signer.signTypedData(typedData(binding, obs));
}

export async function recoverObservationSigner(binding: ObservationBinding, obs: Observation, signature: Hex): Promise<Address> {
  return recoverTypedDataAddress({ ...typedData(binding, obs), signature });
}
