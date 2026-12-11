import type { Statement } from "@agent-bank/sdk";
import { useMemo } from "react";
import { idleCaptionOf, liveStory, MALL_CAST } from "../lib/liveStory";
import { StockMall } from "./StockMall";

type Props = {
  readonly statement: Statement | null;
};

/** The owner's plan, live in the Stock Mall: each request the bank settles is acted out by the agent's Scout. */
export function LiveMall({ statement }: Props) {
  const story = useMemo(() => liveStory(statement), [statement]);
  if (!story) return null;

  const { planId } = story.plan;
  return (
    <section className="panel stock-mall-panel" aria-labelledby="stock-mall-title">
      <h2 id="stock-mall-title">Stock Mall · plan #{planId}</h2>
      <p className="small muted">
        Live: buys at each stock's shop, refusals at the red gate, stale-data holds and handovers, acted out as the bank
        settles them. Click a Scout or a shop to inspect it.
      </p>
      <StockMall
        key={planId}
        label={`Plan #${planId} in the Stock Mall`}
        mode="live"
        beats={story.beats}
        stage={story.stage}
        cast={MALL_CAST}
        ledger={{ scouts: story.scouts }}
        idleCaption={idleCaptionOf(story)}
      />
    </section>
  );
}
