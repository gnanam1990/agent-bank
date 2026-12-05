import type { FeedReading } from "./types.js";

export interface PaperFillInput {
  readonly reading: FeedReading;
  /** Confirmed test spend in token base units (test USDC: 6 decimals). */
  readonly spendBaseUnits: bigint;
  readonly spendDecimals: number;
  /** Decimals of the stock token the paper quantity is expressed in. */
  readonly tokenDecimals: number;
}

export interface PaperFill {
  /** Simulated stock quantity in token base units, rounded down. Never a custody balance. */
  readonly quantity: bigint;
  readonly decimals: number;
  /** False when rounding down discarded a remainder. */
  readonly exact: boolean;
  readonly simulated: true;
}

/**
 * Paper quantity = spend / per-token NAV. The NAV already includes the stock multiplier, so the
 * multiplier is deliberately not applied again (D04).
 */
export function paperFill(input: PaperFillInput): PaperFill {
  const { reading, spendBaseUnits, spendDecimals, tokenDecimals } = input;
  if (reading.answer <= 0n) throw new RangeError("paper fill needs a positive price");
  if (spendBaseUnits <= 0n) throw new RangeError("paper fill needs a positive spend");
  const numerator = spendBaseUnits * 10n ** BigInt(reading.priceDecimals) * 10n ** BigInt(tokenDecimals);
  const denominator = reading.answer * 10n ** BigInt(spendDecimals);
  return {
    quantity: numerator / denominator,
    decimals: tokenDecimals,
    exact: numerator % denominator === 0n,
    simulated: true,
  };
}

/** Format a fixed-point integer for display, rounding half away from zero to `dp` places. */
export function formatFixed(value: bigint, decimals: number, dp: number): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const drop = decimals - dp;
  const scaled =
    drop > 0 ? (magnitude + 5n * 10n ** BigInt(drop - 1)) / 10n ** BigInt(drop) : magnitude * 10n ** BigInt(-drop);
  const digits = scaled.toString().padStart(dp + 1, "0");
  const whole = digits.slice(0, digits.length - dp);
  const fraction = dp > 0 ? `.${digits.slice(digits.length - dp)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}
