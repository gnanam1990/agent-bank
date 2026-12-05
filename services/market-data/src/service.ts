import type { Address, Hex, LocalAccount } from "viem";
import { buildObservation, ObservationRefused, signObservation, type Observation, type ObservationBinding, type RefusalCode } from "./observation.js";
import { assessReading, type ObservationPolicy } from "./policy.js";
import type { Assessment, FeedReading } from "./types.js";

export type Refusal = "skip" | "fixture" | "no_signer" | RefusalCode;

/** Everything the receipt needs: the reading, the decision, and the signature if one was issued. */
export interface ObservationRecord {
  readonly reading: FeedReading;
  readonly assessment: Assessment;
  readonly binding: ObservationBinding;
  readonly refusal?: Refusal;
  readonly signed?: {
    readonly observation: Observation;
    readonly signature: Hex;
    readonly signer: Address;
    readonly signatureExpiry: number;
  };
}

export interface ObserveInput {
  readonly reading: FeedReading;
  readonly binding: ObservationBinding;
  readonly policy: ObservationPolicy;
  readonly nowSec: number;
  readonly ttlSec: number;
  readonly signer?: LocalAccount;
}

/**
 * Assess a reading and, only if it is live and passes every check, sign an observation bound to
 * the request. A skip is a normal outcome, returned with its reasons rather than thrown.
 */
export async function observeAndSign(input: ObserveInput): Promise<ObservationRecord> {
  const { reading, binding, policy, nowSec, ttlSec, signer } = input;
  const assessment = assessReading(reading, policy, nowSec);
  const base = { reading, assessment, binding };

  if (assessment.decision === "skip") return { ...base, refusal: "skip" };
  if (assessment.fixture) return { ...base, refusal: "fixture" };

  let observation: Observation;
  try {
    observation = buildObservation(reading, binding, { nowSec, ttlSec, maxSourceAgeSec: policy.maxSourceAgeSec });
  } catch (err) {
    if (err instanceof ObservationRefused) return { ...base, refusal: err.code };
    throw err;
  }

  if (!signer) return { ...base, refusal: "no_signer" };
  const signature = await signObservation(signer, binding, observation);
  return { ...base, signed: { observation, signature, signer: signer.address, signatureExpiry: observation.expiry } };
}
