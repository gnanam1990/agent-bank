import type { PendingAction } from "@agent-bank/sdk";
import { txUrl } from "../lib/config";
import { formatRelative } from "../lib/format";
import { actionChip, actionLabel } from "../lib/timeline";
import { Address, Chip, ExplorerLink } from "./ui";

type Props = {
  readonly actions: readonly PendingAction[];
  readonly explorerUrl: string;
  readonly now: number;
  readonly onCancel?: (actionId: string) => void;
  readonly isBusy?: boolean;
};

export function PendingActions({ actions, explorerUrl, now, onCancel, isBusy = false }: Props) {
  if (actions.length === 0) return null;
  return (
    <div className="pending-actions">
      <h4 className="eyebrow">Owner actions</h4>
      <ul className="plain-list">
        {actions.map((action) => (
          <li key={action.id} className="pending-action">
            <div className="row-between">
              <strong>{actionLabel(action.kind)}</strong>
              <Chip chip={actionChip(action.status)} />
            </div>
            <p className="muted small">
              {action.newSigner ? (
                <>
                  New signer <Address value={action.newSigner} /> ·{" "}
                </>
              ) : null}
              prepared {formatRelative(action.createdAt, now)}
              {action.txHash ? (
                <>
                  {" · "}
                  <ExplorerLink href={txUrl(explorerUrl, action.txHash)}>View transaction</ExplorerLink>
                </>
              ) : null}
            </p>
            {onCancel && action.status === "prepared" ? (
              <button type="button" className="btn-ghost btn-small" disabled={isBusy} onClick={() => onCancel(action.id)}>
                Cancel this action
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
