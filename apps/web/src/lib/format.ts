// Display helpers. Token amounts arrive as decimal strings of base units (USDC has 6 decimals);
// times arrive as unix seconds. Everything here is pure so it can be unit tested.

export const USDC_DECIMALS = 6;
const MIN_FRACTION_DIGITS = 2;
const MAX_WHOLE_DIGITS = 12;

export type ParseResult = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };

/** Format base units exactly: at least two fraction digits, trailing zeros beyond that trimmed. */
export function formatUnits(base: string | bigint, decimals: number): string {
  const value = typeof base === "bigint" ? base : BigInt(base);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const whole = (abs / scale).toLocaleString("en-US");
  const fractionFull = (abs % scale).toString().padStart(decimals, "0");
  const keep = Math.max(MIN_FRACTION_DIGITS, fractionFull.replace(/0+$/, "").length);
  const fraction = fractionFull.padEnd(keep, "0").slice(0, keep);
  return `${negative ? "-" : ""}${whole}${fraction.length > 0 ? `.${fraction}` : ""}`;
}

export function formatUsdc(base: string | bigint, decimals: number = USDC_DECIMALS): string {
  return formatUnits(base, decimals);
}

/** Every amount on screen names the unit: "8.00 test USDC". */
export function formatTestUsdc(base: string | bigint, decimals: number = USDC_DECIMALS): string {
  return `${formatUnits(base, decimals)} test USDC`;
}

/** Parse a user-typed USDC amount ("20", "20.5") into base units. */
export function parseUsdcInput(input: string, decimals: number = USDC_DECIMALS): ParseResult {
  const trimmed = input.trim();
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(trimmed);
  if (!match) return { ok: false, error: "Enter an amount like 20 or 20.50." };
  const wholePart = match[1] ?? "0";
  const fractionPart = match[2] ?? "";
  if (fractionPart.length > decimals) return { ok: false, error: `Use at most ${decimals} decimal places.` };
  if (wholePart.length > MAX_WHOLE_DIGITS) return { ok: false, error: "That amount is too large." };
  const value = BigInt(wholePart) * 10n ** BigInt(decimals) + BigInt(fractionPart.padEnd(decimals, "0") || "0");
  if (value === 0n) return { ok: false, error: "Enter an amount greater than zero." };
  return { ok: true, value: value.toString() };
}

export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const RELATIVE_UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];

/** "in 3 days", "5 minutes ago", "now". */
export function formatRelative(targetSec: number, nowSec: number): string {
  const diff = targetSec - nowSec;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of RELATIVE_UNITS) {
    if (abs >= size) return rtf.format(Math.trunc(diff / size), unit);
  }
  return abs < 5 ? "now" : rtf.format(diff, "second");
}

/** A duration such as a source age: "45 s", "12 min", "2.5 h", "3.0 d". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 120) return `${s} s`;
  if (s < 7_200) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${(s / 3_600).toFixed(1)} h`;
  return `${(s / 86_400).toFixed(1)} d`;
}

export function formatDateTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDate(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

/** Up to two initials for an avatar fallback. */
export function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
  return letters.length > 0 ? letters : "?";
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
