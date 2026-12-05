import type { PlanView, PreparedAction } from "@agent-bank/sdk";
import { useId, useState, type FormEvent } from "react";
import { useAction } from "../hooks/useAction";
import { runPreparedAction } from "../lib/actions";
import type { Agent } from "../lib/schemas";
import type { OwnerOps } from "./ownerOps";
import { PendingActions } from "./PendingActions";

type Props = {
  readonly plan: PlanView;
  readonly agents: readonly Agent[];
  readonly ops: OwnerOps;
  readonly now: number;
};

export function PlanControls({ plan, agents, ops, now }: Props) {
  const { isBusy, run } = useAction();
  const [target, setTarget] = useState("");
  const [isConfirmingRevoke, setConfirmingRevoke] = useState(false);
  const selectId = useId();
  const candidates = agents.filter((agent) => agent.handle !== plan.agent.handle);

  const send = async (label: string, prepare: () => Promise<PreparedAction>): Promise<void> => {
    const result = await run(
      `${label}: confirm the transaction in your wallet…`,
      async () => runPreparedAction({ api: ops.api, wallet: ops.getWallet() }, await prepare()),
      () => `${label} submitted. Waiting for the bank's indexer to confirm it on Base Sepolia.`,
    );
    if (result) ops.expectChange();
    else ops.refresh();
  };

  const handleHandover = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!target) return;
    void send(`Handover to @${target}`, () => ops.api.prepareHandover(plan.planId, target));
  };

  const handleRevoke = (): void => {
    setConfirmingRevoke(false);
    void send("Revoke", () => ops.api.prepareRevoke(plan.planId));
  };

  const handleCancel = (actionId: string): void => {
    void run("Cancelling the prepared action…", () => ops.api.cancelAction(actionId), () => "Action cancelled.").then(ops.refresh);
  };

  return (
    <div className="plan-controls">
      <PendingActions actions={plan.pendingActions} explorerUrl={ops.explorerUrl} now={now} onCancel={handleCancel} isBusy={isBusy} />
      {plan.revoked ? null : (
        <>
          <form className="inline-form" onSubmit={handleHandover}>
            <label htmlFor={selectId}>Hand over to another agent</label>
            <div className="inline-row">
              <select id={selectId} value={target} onChange={(e) => setTarget(e.target.value)} disabled={isBusy || candidates.length === 0}>
                <option value="">{candidates.length === 0 ? "Register another agent first" : "Choose an agent"}</option>
                {candidates.map((agent) => (
                  <option key={agent.id} value={agent.handle}>{`@${agent.handle} · ${agent.displayName}`}</option>
                ))}
              </select>
              <button type="submit" className="btn-primary" disabled={isBusy || !target}>
                Hand over
              </button>
            </div>
            <p className="muted small">The cap and this week's spending stay with the plan; only the agent changes.</p>
          </form>
          <div className="revoke-row">
            {isConfirmingRevoke ? (
              <>
                <span>Revoke plan #{plan.planId}? The agent loses access immediately.</span>
                <button type="button" className="btn-danger" disabled={isBusy} onClick={handleRevoke}>
                  Confirm revoke
                </button>
                <button type="button" className="btn-ghost" onClick={() => setConfirmingRevoke(false)}>
                  Keep plan
                </button>
              </>
            ) : (
              <button type="button" className="btn-outline-danger" disabled={isBusy} onClick={() => setConfirmingRevoke(true)}>
                Revoke plan
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
