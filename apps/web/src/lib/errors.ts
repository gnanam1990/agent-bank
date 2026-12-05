import { ApiError } from "./api";
import { WalletError } from "./wallet";

/** One user-facing sentence for any failure; the bank's own message is kept verbatim. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.status === 0 ? err.message : `${err.message} (${err.code})`;
  if (err instanceof WalletError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return "Something went wrong. Try again.";
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}
