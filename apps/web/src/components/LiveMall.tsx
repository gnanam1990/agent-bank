import type { Statement } from "@agent-bank/sdk";
import { useMemo } from "react";
import { scoutCards } from "../lib/mallLedger";
import { castAgents, focusPlan, planBeats, stageFor, type Actor } from "../lib/mallScript";
import { StockMall } from "./StockMall";

const CAST: readonly Actor[] = ["a", "b"];

type Props = {
  readonly statement: Statement | null;
};

/** The owner's plan, live in the Stock Mall: each request the bank settles is acted out by the agent's Scout. */
export function LiveMall({ statement }: Props) {
  const story = useMemo(() => {
    const plan = statement ? focusPlan(statement) : null;
    if (!statement || !plan) return null;
    try {
      return {
        planId: plan.planId,
        handle: plan.agent.handle,
        beats: planBeats(statement, plan.planId),
        stage: stageFor(plan, castAgents(statement, plan.planId)),
        scouts: scoutCards(statement, plan.planId),
      };
    } catch {
      // The mall only retells what the dashboard already lists; a statement it cannot read hides the mall, not the page.
      return null;
    }
  }, [statement]);
  if (!story) return null;

  const who = story.handle ? `@${story.handle}` : "Your agent";
  return (
    <section className="panel stock-mall-panel" aria-labelledby="stock-mall-title">
      <h2 id="stock-mall-title">Stock Mall · plan #{story.planId}</h2>
      <p className="small muted">
        Live: buys at each stock's shop, refusals at the red gate, stale-data holds and handovers, acted out as the bank
        settles them. Click a Scout or a shop to inspect it.
      </p>
      <StockMall
        key={story.planId}
        label={`Plan #${story.planId} in the Stock Mall`}
        mode="live"
        beats={story.beats}
        stage={story.stage}
        cast={CAST}
        ledger={{ scouts: story.scouts }}
        idleCaption={story.stage.revoked ? "Plan revoked: the mall is closed to every agent." : `${who} is waiting for the next request.`}
      />
    </section>
  );
}
