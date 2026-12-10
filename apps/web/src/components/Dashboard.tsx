import type { PlanView } from "@agent-bank/sdk";
import { useCallback, useMemo, useState } from "react";
import { useResource } from "../hooks/useResource";
import { useStatement } from "../hooks/useStatement";
import type { BankApi } from "../lib/api";
import { POLL_FAST_MS, POLL_IDLE_MS } from "../lib/config";
import { formatRelative, nowSec } from "../lib/format";
import type { Agent } from "../lib/schemas";
import type { Session } from "../lib/session";
import type { InjectedWallet } from "../lib/wallet";
import { ActivityTimeline } from "./ActivityTimeline";
import { AgentsPanel } from "./AgentsPanel";
import { CreatePlanForm } from "./CreatePlanForm";
import { LiveMall } from "./LiveMall";
import { MallView } from "./MallView";
import { MandateHistory } from "./MandateHistory";
import type { OwnerOps } from "./ownerOps";
import { PlanCard } from "./PlanCard";
import { PlanControls } from "./PlanControls";
import { ReceiptsList } from "./ReceiptsList";
import { WebhooksPanel } from "./WebhooksPanel";

type Props = {
  readonly api: BankApi;
  readonly session: Session;
  readonly explorerUrl: string;
  readonly getWallet: () => InjectedWallet;
};

const NO_AGENTS: readonly Agent[] = [];

function activeFirst(plans: readonly PlanView[]): PlanView[] {
  return [...plans].sort((a, b) => Number(a.revoked) - Number(b.revoked) || Number(BigInt(b.planId) - BigInt(a.planId)));
}

function Plans({ plans, agents, ops, now }: { readonly plans: readonly PlanView[]; readonly agents: readonly Agent[]; readonly ops: OwnerOps; readonly now: number }) {
  if (plans.length === 0) {
    return <p className="empty panel">No plans yet. Register an agent, then create a plan with a weekly cap.</p>;
  }
  return (
    <div className="plans">
      {activeFirst(plans).map((plan) => (
        <PlanCard key={plan.planId} plan={plan} now={now} explorerUrl={ops.explorerUrl}>
          <PlanControls plan={plan} agents={agents} ops={ops} now={now} />
        </PlanCard>
      ))}
    </div>
  );
}

/** "mall": the full-screen Stock Mall with everything else floating over it; "list": every panel on one page. */
type View = "mall" | "list";

export function Dashboard({ api, session, explorerUrl, getWallet }: Props) {
  const { statement, error, updatedAt, isFast, refresh, expectChange } = useStatement(api);
  const agents = useResource(useCallback(() => api.listAgents(), [api]));
  const ops = useMemo<OwnerOps>(() => ({ api, session, explorerUrl, getWallet, refresh, expectChange }), [api, session, explorerUrl, getWallet, refresh, expectChange]);
  const [view, setView] = useState<View>("mall");
  const now = nowSec();
  const agentList = agents.data ?? NO_AGENTS;
  const cadence = `${(isFast ? POLL_FAST_MS : POLL_IDLE_MS) / 1000} s`;
  const freshness = updatedAt ? `Updated ${formatRelative(updatedAt, now)} · refreshing every ${cadence}` : "Loading statement…";

  const plans = (
    <section aria-labelledby="plans-title">
      <h2 id="plans-title" className="visually-hidden">
        Plans
      </h2>
      {statement ? <Plans plans={statement.plans} agents={agentList} ops={ops} now={now} /> : <p className="empty panel">Loading plans…</p>}
    </section>
  );
  const history = (
    <>
      <ActivityTimeline requests={statement?.requests ?? []} now={now} />
      <ReceiptsList receipts={statement?.receipts ?? []} />
    </>
  );
  const side = (
    <>
      <CreatePlanForm ops={ops} agents={agentList} />
      <AgentsPanel ops={ops} agents={agentList} onRegistered={agents.reload} />
      <MandateHistory events={statement?.mandateEvents ?? []} />
      <WebhooksPanel ops={ops} now={now} />
    </>
  );

  if (view === "mall") {
    return (
      <main id="main" className="dashboard is-mall">
        <MallView
          statement={statement}
          error={error}
          freshness={freshness}
          onRefresh={refresh}
          onListView={() => setView("list")}
          tools={
            <>
              {plans}
              {side}
              {history}
            </>
          }
        />
      </main>
    );
  }

  return (
    <main id="main" className="dashboard">
      <div className="dash-top">
        <div>
          <p className="eyebrow">Owner dashboard</p>
          <h1>Stock Allowance</h1>
        </div>
        <p className="freshness" aria-live="off">
          {freshness}{" "}
          <button type="button" className="btn-ghost btn-small" onClick={refresh}>
            Refresh
          </button>{" "}
          <button type="button" className="btn-small" onClick={() => setView("mall")}>
            Mall view
          </button>
        </p>
      </div>
      {error ? (
        <p className="banner-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dash-grid">
        <div className="dash-main">
          {plans}
          <LiveMall statement={statement} />
          {history}
        </div>
        <div className="dash-side">{side}</div>
      </div>
    </main>
  );
}
