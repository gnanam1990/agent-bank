import type { WebhookEvent } from "@agent-bank/sdk";
import { useCallback, useState, type FormEvent } from "react";
import { useAction } from "../hooks/useAction";
import { useResource } from "../hooks/useResource";
import { formatRelative } from "../lib/format";
import type { WebhookEndpoint } from "../lib/schemas";
import type { OwnerOps } from "./ownerOps";
import { SecretReveal } from "./SecretReveal";

type Props = {
  readonly ops: OwnerOps;
  readonly now: number;
};

interface Revealed {
  readonly title: string;
  readonly secret: string;
}

const RECENT_EVENTS = 8;

function EndpointList({ endpoints, isBusy, onRotate }: { readonly endpoints: readonly WebhookEndpoint[]; readonly isBusy: boolean; readonly onRotate: (id: string) => void }) {
  if (endpoints.length === 0) return <p className="empty">No endpoints yet.</p>;
  return (
    <ul className="plain-list">
      {endpoints.map((endpoint) => (
        <li key={endpoint.id} className="row-between endpoint">
          <div>
            <p className="break-all">{endpoint.url}</p>
            <p className="small muted">{`Key ${endpoint.kid}${endpoint.previousKid ? ` · previous ${endpoint.previousKid}` : ""}`}</p>
          </div>
          <button type="button" className="btn-ghost btn-small" disabled={isBusy} onClick={() => onRotate(endpoint.id)}>
            Rotate secret
          </button>
        </li>
      ))}
    </ul>
  );
}

function EventList({ events, now }: { readonly events: readonly WebhookEvent[]; readonly now: number }) {
  const recent = [...events].sort((a, b) => b.sequence - a.sequence).slice(0, RECENT_EVENTS);
  if (recent.length === 0) return <p className="empty">No events yet.</p>;
  return (
    <ul className="plain-list events">
      {recent.map((event) => (
        <li key={event.id} className="small">
          <code>{event.type}</code> {`#${event.sequence} · ${event.resource.kind} ${event.resource.id} · ${formatRelative(event.createdAt, now)}`}
        </li>
      ))}
    </ul>
  );
}

export function WebhooksPanel({ ops, now }: Props) {
  const { api } = ops;
  const endpoints = useResource(useCallback(() => api.listWebhooks(), [api]));
  const events = useResource(useCallback(() => api.listEvents(), [api]));
  const { isBusy, run } = useAction();
  const [url, setUrl] = useState("");
  const [revealed, setRevealed] = useState<Revealed | null>(null);

  const handleAdd = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const created = await run("Adding the webhook endpoint…", () => api.createWebhook(url.trim()), () => "Webhook endpoint added.");
    if (!created) return;
    setRevealed({ title: `Signing secret for ${created.url}`, secret: created.secret });
    setUrl("");
    endpoints.reload();
  };

  const handleRotate = async (id: string): Promise<void> => {
    const rotated = await run("Rotating the signing secret…", () => api.rotateWebhook(id), (r) => `Secret rotated to key ${r.kid}.`);
    if (!rotated) return;
    setRevealed({ title: `New signing secret (key ${rotated.kid})`, secret: rotated.secret });
    endpoints.reload();
  };

  return (
    <section className="panel" aria-labelledby="webhooks-title">
      <h2 id="webhooks-title">Webhooks</h2>
      {revealed ? (
        <SecretReveal
          title={revealed.title}
          secret={revealed.secret}
          warning="Shown once. Store it where your receiver verifies signatures."
          onDismiss={() => setRevealed(null)}
        />
      ) : null}
      {endpoints.error ? <p className="form-error">{endpoints.error}</p> : null}
      <EndpointList endpoints={endpoints.data ?? []} isBusy={isBusy} onRotate={(id) => void handleRotate(id)} />
      <form className="inline-form" onSubmit={(e) => void handleAdd(e)}>
        <label htmlFor="webhook-url">Endpoint URL</label>
        <div className="inline-row">
          <input id="webhook-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks/agent-bank" required />
          <button type="submit" className="btn-primary" disabled={isBusy}>
            Add
          </button>
        </div>
      </form>
      <div className="row-between">
        <h3 className="subhead">Recent events</h3>
        <button type="button" className="btn-ghost btn-small" onClick={events.reload}>
          Refresh
        </button>
      </div>
      {events.error ? <p className="form-error">{events.error}</p> : <EventList events={events.data ?? []} now={now} />}
    </section>
  );
}
