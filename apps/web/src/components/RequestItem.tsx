import type { PaperFillView, RequestView } from "@agent-bank/sdk";
import { formatRelative, formatTestUsdc } from "../lib/format";
import { agentLabel, blockedByLabel, requestChip } from "../lib/timeline";
import { ObservationDetails } from "./ObservationDetails";
import { Chip, ExplorerLink } from "./ui";

type Props = {
  readonly request: RequestView;
  readonly now: number;
};

/** A paper fill is a simulation: always labelled, never presented as stock the owner holds. */
export function PaperFillNote({ fill }: { readonly fill: PaperFillView }) {
  return (
    <p className="paper-fill">
      <strong>{fill.label}</strong>
      {` · ${fill.display} ${fill.symbol} at ${fill.priceDisplay} · `}
      <em>paper only, not held</em>
    </p>
  );
}

function Execution({ execution }: { readonly execution: NonNullable<RequestView["execution"]> }) {
  return (
    <p className="small">
      <ExplorerLink href={execution.explorerUrl}>Transaction on BaseScan</ExplorerLink>
      {` · ${execution.status}`}
      {execution.blockNumber ? ` · block ${execution.blockNumber}` : ""}
      {execution.revertReason ? <span className="text-danger">{` · ${execution.revertReason}`}</span> : null}
    </p>
  );
}

export function RequestItem({ request, now }: Props) {
  const blockedBy = blockedByLabel(request.blockedBy);
  return (
    <li className={`timeline-item tone-${requestChip(request.status).tone}`}>
      <div className="row-between">
        <p className="timeline-title">
          <strong>{formatTestUsdc(request.amount)}</strong>
          <span className="muted">{` · ${agentLabel(request.agent)} · v${request.version}`}</span>
        </p>
        <Chip chip={requestChip(request.status)} />
      </div>
      {request.purpose ? <p className="small">{request.purpose}</p> : null}
      {request.message ? <p className="bank-message">{request.message}</p> : null}
      {blockedBy ? (
        <p className="small muted">
          Blocked by: <strong>{blockedBy}</strong>
          {request.reason ? ` (${request.reason})` : ""}
        </p>
      ) : null}
      {request.execution ? <Execution execution={request.execution} /> : null}
      {request.paperFill ? <PaperFillNote fill={request.paperFill} /> : null}
      {request.observation ? <ObservationDetails observation={request.observation} isOpen={request.status === "skipped"} /> : null}
      <p className="small muted">
        <time dateTime={new Date(request.createdAt * 1000).toISOString()}>{formatRelative(request.createdAt, now)}</time>
      </p>
    </li>
  );
}
