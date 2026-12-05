import type { ReceiptView } from "@agent-bank/sdk";
import { formatTestUsdc } from "../lib/format";
import { agentLabel, byBlockDesc, receiptChip } from "../lib/timeline";
import { PaperFillNote } from "./RequestItem";
import { Address, Chip, ExplorerLink } from "./ui";

type Props = {
  readonly receipts: readonly ReceiptView[];
};

export function ReceiptsList({ receipts }: Props) {
  const ordered = byBlockDesc(receipts);
  return (
    <section className="panel" aria-labelledby="receipts-title">
      <h2 id="receipts-title">Receipts</h2>
      {ordered.length === 0 ? (
        <p className="empty">No spending yet this plan.</p>
      ) : (
        <ul className="plain-list receipts">
          {ordered.map((receipt) => (
            <li key={`${receipt.txHash}:${receipt.logIndex}`} className="receipt">
              <div className="row-between">
                <p className="timeline-title">
                  <strong>{formatTestUsdc(receipt.amount)}</strong>
                  <span className="muted">{` · ${agentLabel(receipt.agent)} · v${receipt.version} · plan #${receipt.planId}`}</span>
                </p>
                <Chip chip={receiptChip(receipt)} />
              </div>
              {receipt.paperFill ? (
                <PaperFillNote fill={receipt.paperFill} />
              ) : (
                <p className="small">
                  Paid to <Address value={receipt.recipient} />
                </p>
              )}
              <p className="small">
                <ExplorerLink href={receipt.explorerUrl}>{`Block ${receipt.blockNumber}`}</ExplorerLink>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
