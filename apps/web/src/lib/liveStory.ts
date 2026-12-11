import type { PlanView, Statement } from "@agent-bank/sdk";
import { scoutCards, type ScoutCard } from "./mallLedger";
import { castAgents, focusPlan, planBeats, stageFor, type Actor, type MallBeat, type Stage } from "./mallScript";

/** The two Scouts the Stock Mall casts, in the order agents first held the plan. */
export const MALL_CAST: readonly Actor[] = ["a", "b"];

/** The owner's plan as the Stock Mall tells it. */
export interface LiveStory {
  readonly plan: PlanView;
  readonly handle: string | null;
  readonly beats: readonly MallBeat[];
  readonly stage: Stage;
  readonly scouts: Partial<Record<Actor, ScoutCard>>;
}

/** The newest live plan's story; null before the first plan, or for a statement the mall cannot read. */
export function liveStory(statement: Statement | null): LiveStory | null {
  const plan = statement ? focusPlan(statement) : null;
  if (!statement || !plan) return null;
  try {
    return {
      plan,
      handle: plan.agent.handle ?? null,
      beats: planBeats(statement, plan.planId),
      stage: stageFor(plan, castAgents(statement, plan.planId)),
      scouts: scoutCards(statement, plan.planId),
    };
  } catch {
    // The mall only retells what the dashboard already lists: a statement it cannot read hides the story, not the page.
    return null;
  }
}

/** What the mall says while no beat is playing. */
export function idleCaptionOf(story: LiveStory): string {
  if (story.stage.revoked) return "Plan revoked: the mall is closed to every agent.";
  return `${story.handle ? `@${story.handle}` : "Your agent"} is waiting for the next request.`;
}

/**
 * What the mall says when it has no story to tell. "No plan yet" only once a statement confirms it: before one
 * arrives, or when it fails, the owner may well have plans.
 */
export function openMallCaption(statement: Statement | null, error: string | null): string {
  if (!statement) return `The Stock Mall is open. ${error ? "Your plans could not be loaded." : "Loading your plans…"}`;
  if (statement.plans.length === 0) return "The Stock Mall is open. No plan yet.";
  return "The Stock Mall is open. Your plans are in Owner tools.";
}
