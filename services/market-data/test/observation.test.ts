import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildObservation,
  OBSERVATION_TYPE_STRING,
  ObservationRefused,
  observationDigest,
  recoverObservationSigner,
  signObservation,
} from "../src/observation.js";
import { binding, liveReading, TEST_SIGNER_KEY, TSLA_ANSWER, TSLA_FEED, TSLA_ROUND, TSLA_UPDATED_AT } from "./fixtures.js";

const NOW = TSLA_UPDATED_AT + 120;
const OPTS = { nowSec: NOW, ttlSec: 300, maxSourceAgeSec: 90_000 };

describe("buildObservation", () => {
  it("binds the reading to the plan, request, version and asset", () => {
    const obs = buildObservation(liveReading(), binding(), OPTS);
    expect(obs).toEqual({
      planId: 1n,
      requestId: binding().requestId,
      version: 1,
      asset: binding().asset,
      sourceChainId: 8453n,
      feed: TSLA_FEED,
      roundId: TSLA_ROUND,
      price: TSLA_ANSWER,
      priceDecimals: 8,
      sourceTimestamp: TSLA_UPDATED_AT,
      expiry: NOW + 300,
    });
  });

  it("never lets the signature outlive the source freshness window", () => {
    const obs = buildObservation(liveReading(), binding(), { ...OPTS, maxSourceAgeSec: 200 });
    expect(obs.expiry).toBe(TSLA_UPDATED_AT + 200);
  });

  it("refuses an observation for a different asset than the plan's stock", () => {
    const other = binding({ asset: "0xb200000000000000000000Ab99cFa739E253872B" });
    expect(() => buildObservation(liveReading(), other, OPTS)).toThrow(ObservationRefused);
  });

  it("matches asset addresses regardless of checksum case", () => {
    const lower = binding({ asset: binding().asset.toLowerCase() as `0x${string}` });
    expect(() => buildObservation(liveReading(), lower, OPTS)).not.toThrow();
  });

  it("refuses when the freshness window has already closed", () => {
    expect(() => buildObservation(liveReading(), binding(), { ...OPTS, maxSourceAgeSec: 60 })).toThrow(
      /expired/,
    );
  });

  it("refuses a non-positive, fractional or NaN ttl or freshness window", () => {
    expect(() => buildObservation(liveReading(), binding(), { ...OPTS, ttlSec: 0 })).toThrow(/ttl/);
    expect(() => buildObservation(liveReading(), binding(), { ...OPTS, ttlSec: Number.NaN })).toThrow(/ttl/);
    expect(() => buildObservation(liveReading(), binding(), { ...OPTS, ttlSec: 1.5 })).toThrow(/ttl/);
    expect(() => buildObservation(liveReading(), binding(), { ...OPTS, maxSourceAgeSec: Number.NaN })).toThrow(/ttl/);
  });

  it("M2 refuses a reading from a chain other than Base Mainnet", () => {
    expect(() => buildObservation(liveReading({ sourceChainId: 1 }), binding(), OPTS)).toThrow(/source chain/);
  });

  it("M2 refuses a reading from a feed other than the plan's pinned feed", () => {
    const reading = liveReading({ feed: "0x000000000000000000000000000000000000dEaD" });
    expect(() => buildObservation(reading, binding(), OPTS)).toThrow(/feed/);
  });

  it("M1 refuses a non-live reading even when called directly", () => {
    expect(() => buildObservation(liveReading({ source: "fixture" }), binding(), OPTS)).toThrow(/live/);
  });
});

describe("EIP-712 signing", () => {
  const account = privateKeyToAccount(TEST_SIGNER_KEY);

  it("uses the exact Observation type the contract hashes", () => {
    expect(OBSERVATION_TYPE_STRING).toBe(
      "Observation(uint256 planId,bytes32 requestId,uint32 version,address asset,uint256 sourceChainId,address feed,uint80 roundId,int256 price,uint8 priceDecimals,uint48 sourceTimestamp,uint48 expiry)",
    );
  });

  it("round-trips: the recovered signer is the observation signer", async () => {
    const obs = buildObservation(liveReading(), binding(), OPTS);
    const sig = await signObservation(account, binding(), obs);
    expect(await recoverObservationSigner(binding(), obs, sig)).toBe(account.address);
  });

  it("D03 an altered observation no longer recovers to the signer", async () => {
    const obs = buildObservation(liveReading(), binding(), OPTS);
    const sig = await signObservation(account, binding(), obs);
    const altered = { ...obs, price: obs.price * 2n };
    expect(await recoverObservationSigner(binding(), altered, sig)).not.toBe(account.address);
  });

  it("D03 a signature for one plan or deployment does not transfer to another", async () => {
    const obs = buildObservation(liveReading(), binding(), OPTS);
    const otherPlan = { ...obs, planId: 2n };
    expect(observationDigest(binding(), otherPlan)).not.toBe(observationDigest(binding(), obs));
    const otherDeployment = binding({ plansContract: "0x000000000000000000000000000000000000dEaD" });
    expect(observationDigest(otherDeployment, obs)).not.toBe(observationDigest(binding(), obs));
    const otherChain = binding({ chainId: 8453 });
    expect(observationDigest(otherChain, obs)).not.toBe(observationDigest(binding(), obs));
  });
});
