/** JSON with integer quantities as decimal strings, per the API contract (no precision loss). */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
}
