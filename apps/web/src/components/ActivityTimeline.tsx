import type { RequestView } from "@agent-bank/sdk";
import { newestFirst } from "../lib/timeline";
import { RequestItem } from "./RequestItem";

type Props = {
  readonly requests: readonly RequestView[];
  readonly now: number;
};

export function ActivityTimeline({ requests, now }: Props) {
  const ordered = newestFirst(requests);
  return (
    <section className="panel" aria-labelledby="activity-title">
      <h2 id="activity-title">Activity</h2>
      <p className="muted small">Every spend request from your agents: confirmed, refused, skipped or pending, with the bank's reason.</p>
      {ordered.length === 0 ? (
        <p className="empty">No requests yet. When an agent asks to spend, it shows up here.</p>
      ) : (
        <ol className="timeline">
          {ordered.map((request) => (
            <RequestItem key={request.id} request={request} now={now} />
          ))}
        </ol>
      )}
    </section>
  );
}
