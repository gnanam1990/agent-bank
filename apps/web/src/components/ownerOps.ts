import type { BankApi } from "../lib/api";
import type { Session } from "../lib/session";
import type { InjectedWallet } from "../lib/wallet";

/** What the owner panels need to act: the bank API, the signed-in session, the wallet and statement controls. */
export interface OwnerOps {
  readonly api: BankApi;
  readonly session: Session;
  readonly explorerUrl: string;
  readonly getWallet: () => InjectedWallet;
  readonly refresh: () => void;
  readonly expectChange: () => void;
}
