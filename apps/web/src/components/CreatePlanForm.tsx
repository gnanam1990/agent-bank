import { useState, type FormEvent } from "react";
import { useAction } from "../hooks/useAction";
import { buildPlanInput, EMPTY_PLAN_FORM, type PlanFormValues } from "../lib/planForm";
import type { Agent } from "../lib/schemas";
import type { OwnerOps } from "./ownerOps";

type Props = {
  readonly ops: OwnerOps;
  readonly agents: readonly Agent[];
};

export function CreatePlanForm({ ops, agents }: Props) {
  const { isBusy, run } = useAction();
  const [form, setForm] = useState<PlanFormValues>(EMPTY_PLAN_FORM);
  const [error, setError] = useState<string | null>(null);
  const set = (field: keyof PlanFormValues, value: string): void => setForm((prev) => ({ ...prev, [field]: value }));

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const built = buildPlanInput(form);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(null);
    const hash = await run(
      "Preparing the plan: confirm the transaction in your wallet…",
      async () => ops.getWallet().sendCall((await ops.api.preparePlan(built.input)).call),
      () => "Plan transaction sent. It appears here once the bank's indexer sees it on Base Sepolia.",
    );
    if (!hash) return;
    setForm(EMPTY_PLAN_FORM);
    ops.expectChange();
  };

  return (
    <section className="panel" aria-labelledby="create-plan-title">
      <h2 id="create-plan-title">Create a plan</h2>
      <form className="stack-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <label>
          Agent
          <select value={form.agentHandle} onChange={(e) => set("agentHandle", e.target.value)} required>
            <option value="">{agents.length === 0 ? "Register an agent first" : "Choose an agent"}</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.handle}>{`@${agent.handle} · ${agent.displayName}`}</option>
            ))}
          </select>
        </label>
        <label>
          Weekly cap (test USDC)
          <input value={form.cap} onChange={(e) => set("cap", e.target.value)} inputMode="decimal" placeholder="20.00" required />
        </label>
        <label>
          Payee (optional)
          <input value={form.payee} onChange={(e) => set("payee", e.target.value)} placeholder="Bank demo payee" autoComplete="off" spellCheck={false} />
        </label>
        <label>
          Duration in days (optional)
          <input value={form.durationDays} onChange={(e) => set("durationDays", e.target.value)} inputMode="numeric" placeholder="Bank default" />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn-primary" disabled={isBusy}>
          Create plan
        </button>
      </form>
    </section>
  );
}
