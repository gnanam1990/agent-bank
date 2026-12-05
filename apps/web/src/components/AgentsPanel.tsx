import { useState, type FormEvent } from "react";
import { useAction } from "../hooks/useAction";
import { agentPath } from "../lib/route";
import type { Agent, RegisteredAgent } from "../lib/schemas";
import { Avatar } from "./Avatar";
import type { OwnerOps } from "./ownerOps";
import { SecretReveal } from "./SecretReveal";
import { Address } from "./ui";

type Props = {
  readonly ops: OwnerOps;
  readonly agents: readonly Agent[];
  readonly onRegistered: () => void;
};

const EMPTY_FORM = { handle: "", displayName: "", signer: "", photoUrl: "" };
const HANDLE_PATTERN = "[a-z0-9](?:[a-z0-9\\-]{1,30})[a-z0-9]";

function RegisterAgentForm({ ops, onRegistered }: Omit<Props, "agents">) {
  const { isBusy, run } = useAction();
  const [form, setForm] = useState(EMPTY_FORM);
  const [created, setCreated] = useState<RegisteredAgent | null>(null);

  const update = (field: keyof typeof EMPTY_FORM) => (value: string) => setForm((prev) => ({ ...prev, [field]: value }));

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const photoUrl = form.photoUrl.trim();
    const input = {
      handle: form.handle.trim().toLowerCase(),
      displayName: form.displayName.trim(),
      signer: form.signer.trim(),
      ...(photoUrl ? { photoUrl } : {}),
    };
    const result = await run("Registering the agent…", () => ops.api.registerAgent(input), (r) => `Agent @${r.agent.handle} registered.`);
    if (!result) return;
    setCreated(result);
    setForm(EMPTY_FORM);
    onRegistered();
  };

  return (
    <>
      {created ? (
        <SecretReveal
          title={`API key for @${created.agent.handle}`}
          secret={created.apiKey}
          warning="Shown once. Give it to the agent now; the bank stores only a hash and cannot show it again."
          onDismiss={() => setCreated(null)}
        />
      ) : null}
      <form className="stack-form" onSubmit={(e) => void handleSubmit(e)}>
        <label>
          Handle
          <input value={form.handle} onChange={(e) => update("handle")(e.target.value)} required pattern={HANDLE_PATTERN} placeholder="atlas-buyer" autoComplete="off" />
          <span className="hint">3–32 characters: a–z, 0–9 and inner hyphens.</span>
        </label>
        <label>
          Display name
          <input value={form.displayName} onChange={(e) => update("displayName")(e.target.value)} required maxLength={64} />
        </label>
        <label>
          Signer address
          <input value={form.signer} onChange={(e) => update("signer")(e.target.value)} required pattern="0x[0-9a-fA-F]{40}" placeholder="0x…" autoComplete="off" spellCheck={false} />
          <span className="hint">The key the agent signs spend requests with.</span>
        </label>
        <label>
          Photo URL (optional)
          <input value={form.photoUrl} onChange={(e) => update("photoUrl")(e.target.value)} type="url" pattern="https://.+" placeholder="https://…" />
        </label>
        <button type="submit" className="btn-primary" disabled={isBusy}>
          Register agent
        </button>
      </form>
    </>
  );
}

export function AgentsPanel({ ops, agents, onRegistered }: Props) {
  return (
    <section className="panel" aria-labelledby="agents-title">
      <h2 id="agents-title">Agents</h2>
      {agents.length === 0 ? <p className="empty">No agents yet. Register one to create a plan.</p> : null}
      <ul className="plain-list agent-list">
        {agents.map((agent) => (
          <li key={agent.id} className="agent-row">
            <Avatar name={agent.displayName} photoUrl={agent.photoUrl} />
            <div>
              <p>
                <strong>{agent.displayName}</strong> <span className="muted">@{agent.handle}</span>
              </p>
              <p className="small">
                Signer <Address value={agent.signer} /> · <a href={agentPath(agent.handle)}>Public page</a>
              </p>
            </div>
          </li>
        ))}
      </ul>
      <h3 className="subhead">Register an agent</h3>
      <RegisterAgentForm ops={ops} onRegistered={onRegistered} />
    </section>
  );
}
