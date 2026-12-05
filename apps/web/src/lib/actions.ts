import type { PendingAction, PreparedAction } from "@agent-bank/sdk";
import type { Hex } from "viem";
import type { BankApi } from "./api";
import { WalletError, type InjectedWallet } from "./wallet";

export interface ActionDeps {
  readonly api: Pick<BankApi, "markSubmitted" | "cancelAction">;
  readonly wallet: Pick<InjectedWallet, "sendCall">;
}

export interface ActionResult {
  readonly txHash: Hex;
  readonly action: PendingAction;
}

/**
 * Send an owner action (handover or revoke) prepared by the bank, then tell the bank the transaction hash so the
 * indexer can confirm it. If the owner rejects in the wallet, the bank's pending action is cancelled.
 */
export async function runPreparedAction(deps: ActionDeps, prepared: PreparedAction): Promise<ActionResult> {
  let txHash: Hex;
  try {
    txHash = await deps.wallet.sendCall(prepared.call);
  } catch (err) {
    if (err instanceof WalletError && err.code === "rejected") {
      try {
        await deps.api.cancelAction(prepared.action.id);
      } catch {
        throw new WalletError("rejected", `${err.message} The bank still lists the ${prepared.action.kind} as prepared; it expires on its own.`);
      }
    }
    throw err;
  }
  const action = await deps.api.markSubmitted(prepared.action.id, txHash);
  return { txHash, action };
}
