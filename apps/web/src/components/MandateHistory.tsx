import type { MandateEvent } from "@agent-bank/sdk";
import { byBlockDesc, mandateLabel, receiptChip } from "../lib/timeline";
import { Address, Chip, ExplorerLink } from "./ui";

type Props = {
  readonly events: readonly MandateEvent[];
};

function SignerChange({ event }: { readonly event: MandateEvent }) {
  if (event.oldSigner && event.newSigner) {
    return (
      <>
        <Address value={event.oldSigner} /> → <Address value={event.newSigner} />
      </>
    );
  }
  const signer = event.newSigner ?? event.oldSigner;
  return signer ? <Address value={signer} /> : null;
}

export function MandateHistory({ events }: Props) {
  const ordered = byBlockDesc(events);
  return (
    <section className="panel" aria-labelledby="mandate-title">
      <h2 id="mandate-title">Mandate history</h2>
      {ordered.length === 0 ? (
        <p className="empty">No plan changes yet.</p>
      ) : (
        <ol className="plain-list mandate-list">
          {ordered.map((event) => (
            <li key={`${event.txHash}:${event.kind}:${event.version}`} className="mandate-item">
              <div className="row-between">
                <strong>{mandateLabel(event.kind)}</strong>
                <Chip chip={receiptChip(event)} />
              </div>
              <p className="small">
                {`Plan #${event.planId} · v${event.version} · `}
                <SignerChange event={event} />
              </p>
              <p className="small">
                <ExplorerLink href={event.explorerUrl}>{`Block ${event.blockNumber}`}</ExplorerLink>
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
