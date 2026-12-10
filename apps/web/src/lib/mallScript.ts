import type { MandateEvent, PlanView, RequestView, Statement } from "@agent-bank/sdk";
import { formatTestUsdc, formatUsdc, shortAddress } from "./format";

// Turns a plan's real activity into the beats the Stock Mall acts out: a Scout buys at the stock shop, is stopped at
// the gate, holds back on stale data, passes the plan's glow to another Scout, or the lights go down on a revoke.
// Pure, so the story is unit tested; the 3D scene only animates what these beats say.

/** The two Scout models: A (blue) and B (white and amber). Further agents take turns with them. */
export type Actor = "a" | "b";

/** What a beat did to the plan's money: spent it, was refused or held back, or changed the plan itself. */
export type Tone = "plan" | "spent" | "refused" | "held" | "revoked";

export interface BeatNote {
  readonly tone: Tone;
  /** USDC base units that left the plan; null when no money moved or the bank gave no amount. */
  readonly amount: string | null;
}

/** The (simulated) stock a buy got: the shop the Scout walks to. */
export interface BeatFill {
  readonly symbol: string;
  readonly display: string;
}

interface BeatBase {
  /** Stable across polls, so a beat already played is never played again. */
  readonly key: string;
  /** Caption shown and announced while the beat plays. */
  readonly label: string;
  /** Unix seconds (estimated from the block for on-chain events); orders the story. */
  readonly at: number;
  readonly note: BeatNote;
}

export type ActorBeat = BeatBase & {
  readonly kind: "arrive" | "buy" | "refused" | "skipped" | "revoked";
  readonly actor: Actor;
  readonly fill?: BeatFill;
};
export type HandoverBeat = BeatBase & { readonly kind: "handover"; readonly from: Actor; readonly to: Actor };
export type MallBeat = ActorBeat | HandoverBeat;

export interface Stage {
  /** Which Scout stands in the plan's glow; null once the plan is revoked. */
  readonly holder: Actor | null;
  readonly revoked: boolean;
}

/** Base Sepolia's block time, used to place on-chain events among the bank's timestamped requests. */
const BLOCK_SECONDS = 2;
const ACTORS: readonly Actor[] = ["a", "b"];

const lower = (address: string): string => address.toLowerCase();

function byPlanIdDesc(a: PlanView, b: PlanView): number {
  const diff = BigInt(b.planId) - BigInt(a.planId);
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

/** The plan the mall shows: the newest active plan, else the newest revoked one. */
export function focusPlan(statement: Statement): PlanView | null {
  const sorted = [...statement.plans].sort(byPlanIdDesc);
  return sorted.find((plan) => !plan.revoked) ?? sorted[0] ?? null;
}

function blockTime(plan: PlanView | undefined, blockNumber: string): number {
  if (!plan) return Number(blockNumber) * BLOCK_SECONDS;
  return plan.readAt - (Number(plan.sourceBlock) - Number(blockNumber)) * BLOCK_SECONDS;
}

interface PlanHistory {
  readonly plan: PlanView | undefined;
  readonly requests: readonly RequestView[];
  readonly mandates: readonly MandateEvent[];
}

function historyOf(statement: Statement, planId: string): PlanHistory {
  return {
    plan: statement.plans.find((p) => p.planId === planId),
    requests: statement.requests.filter((r) => r.planId === planId),
    mandates: statement.mandateEvents.filter((e) => e.planId === planId && !e.superseded),
  };
}

/** Each signer the plan has had, cast as Scout A or B in the order they first appeared. */
export function castAgents(statement: Statement, planId: string): Map<string, Actor> {
  const { plan, requests, mandates } = historyOf(statement, planId);
  const sightings: { readonly signer: string; readonly at: number }[] = [];
  for (const event of mandates) {
    const at = blockTime(plan, event.blockNumber);
    for (const signer of [event.oldSigner, event.newSigner]) if (signer) sightings.push({ signer, at });
  }
  for (const request of requests) sightings.push({ signer: request.agent.signer, at: request.createdAt });
  if (plan) sightings.push({ signer: plan.agent.signer, at: Number.POSITIVE_INFINITY });

  const cast = new Map<string, Actor>();
  for (const { signer } of sightings.sort((x, y) => x.at - y.at)) {
    const key = lower(signer);
    if (!cast.has(key)) cast.set(key, ACTORS[cast.size % ACTORS.length] ?? "a");
  }
  return cast;
}

/** Each signer's @handle, for the signers that have one, keyed by lower-cased address. */
export function namesOf(statement: Statement, planId: string): Map<string, string> {
  const { plan, requests } = historyOf(statement, planId);
  const names = new Map<string, string>();
  for (const agent of [...requests.map((r) => r.agent), ...(plan ? [plan.agent] : [])]) {
    if (agent.handle) names.set(lower(agent.signer), `@${agent.handle}`);
  }
  return names;
}

function refusalReason(request: RequestView): string {
  if (request.status === "reverted") return "the chain reverted the spend";
  if (request.requested && request.available) {
    return `asked ${formatTestUsdc(request.requested)}, ${formatTestUsdc(request.available)} left this week`;
  }
  return request.message ?? "the plan's rules said no";
}

function skipReason(request: RequestView): string {
  const reason = request.observation?.reasons[0];
  if (reason) return `market data failed the check (${reason})`;
  return request.message ?? "market data failed the check";
}

function requestBeat(request: RequestView, who: string, actor: Actor): MallBeat | null {
  const base = { key: `request:${request.id}`, at: request.createdAt, actor };
  switch (request.status) {
    case "confirmed": {
      const fill = request.paperFill;
      const spent = formatTestUsdc(request.amount);
      const note = { tone: "spent", amount: request.amount } as const;
      if (!fill) return { ...base, kind: "buy", note, label: `${who} spent ${spent}` };
      const label = `${who} bought ${fill.display} ${fill.symbol} for ${spent} (simulated)`;
      return { ...base, kind: "buy", note, label, fill: { symbol: fill.symbol, display: fill.display } };
    }
    case "refused":
    case "reverted":
      return { ...base, kind: "refused", note: { tone: "refused", amount: null }, label: `${who} was refused: ${refusalReason(request)}` };
    case "skipped":
      return { ...base, kind: "skipped", note: { tone: "held", amount: null }, label: `${who} held back: ${skipReason(request)}` };
    default:
      return null;
  }
}

function mandateBeat(event: MandateEvent, at: number, who: (signer: string | null) => string, actorOf: (signer: string | null) => Actor): MallBeat {
  const key = `mandate:${event.txHash}:${event.kind}`;
  const note = { tone: event.kind === "revoked" ? "revoked" : "plan", amount: null } as const;
  switch (event.kind) {
    case "created":
      return { key, at, note, kind: "arrive", actor: actorOf(event.newSigner), label: `Plan created for ${who(event.newSigner)}` };
    case "replaced":
      return { key, at, note, kind: "handover", from: actorOf(event.oldSigner), to: actorOf(event.newSigner), label: `Plan handed over from ${who(event.oldSigner)} to ${who(event.newSigner)}` };
    case "revoked":
      return { key, at, note, kind: "revoked", actor: actorOf(event.oldSigner), label: "Plan revoked: no agent can spend from it" };
  }
}

/** The plan's story in the order it happened: settled requests and its canonical on-chain events. */
export function planBeats(statement: Statement, planId: string): MallBeat[] {
  const { plan, requests, mandates } = historyOf(statement, planId);
  const cast = castAgents(statement, planId);
  const names = namesOf(statement, planId);
  const who = (signer: string | null): string => (signer ? (names.get(lower(signer)) ?? shortAddress(signer)) : "nobody");
  const actorOf = (signer: string | null): Actor => (signer ? (cast.get(lower(signer)) ?? "a") : "a");

  const fromRequests = requests.flatMap((r) => {
    const beat = requestBeat(r, who(r.agent.signer), actorOf(r.agent.signer));
    return beat ? [beat] : [];
  });
  const fromChain = mandates.map((e) => mandateBeat(e, blockTime(plan, e.blockNumber), who, actorOf));
  return [...fromChain, ...fromRequests].sort((x, y) => x.at - y.at);
}

/** Beats not played yet, in story order. */
export function newBeats(beats: readonly MallBeat[], seen: ReadonlySet<string>): MallBeat[] {
  return beats.filter((beat) => !seen.has(beat.key));
}

/** Where the mall rests between beats: the glow under the current agent, or dark once revoked. */
export function stageFor(plan: PlanView, cast: ReadonlyMap<string, Actor>): Stage {
  if (plan.revoked) return { holder: null, revoked: true };
  return { holder: cast.get(lower(plan.agent.signer)) ?? "a", revoked: false };
}

/** The judge walkthrough, acted out on the sign-in page with no account: illustrative amounts, no chain reads. */
const PLAN_NOTE: BeatNote = { tone: "plan", amount: null };
const REFUSED_NOTE: BeatNote = { tone: "refused", amount: null };

export const DEMO_BEATS: readonly MallBeat[] = [
  { key: "demo:1", at: 1, note: PLAN_NOTE, kind: "arrive", actor: "a", label: "Plan created for Scout A: 20.00 test USDC a week" },
  {
    key: "demo:2",
    at: 2,
    note: { tone: "spent", amount: "12000000" },
    kind: "buy",
    actor: "a",
    fill: { symbol: "TSLAc", display: "0.0295" },
    label: "Scout A bought 0.0295 TSLAc for 12.00 test USDC (simulated)",
  },
  { key: "demo:3", at: 3, note: PLAN_NOTE, kind: "handover", from: "a", to: "b", label: "Plan handed over from Scout A to Scout B" },
  { key: "demo:4", at: 4, note: REFUSED_NOTE, kind: "refused", actor: "b", label: "Scout B was refused: asked 10.00 test USDC, 8.00 test USDC left this week" },
  { key: "demo:5", at: 5, note: { tone: "held", amount: null }, kind: "skipped", actor: "b", label: "Scout B held back: TSLAc price data is stale" },
  {
    key: "demo:6",
    at: 6,
    note: { tone: "spent", amount: "8000000" },
    kind: "buy",
    actor: "b",
    fill: { symbol: "TSLAc", display: "0.0197" },
    label: "Scout B bought 0.0197 TSLAc for 8.00 test USDC (simulated)",
  },
  { key: "demo:7", at: 7, note: REFUSED_NOTE, kind: "refused", actor: "a", label: "Scout A was refused: no longer the plan's agent" },
];

export interface Pop {
  readonly text: string;
  readonly tone: Tone;
}

/** The word or amount that floats up over a Scout as a beat lands; null for beats that move no money. */
export function popFor(beat: MallBeat): Pop | null {
  const { tone, amount } = beat.note;
  switch (tone) {
    case "spent":
      return { tone, text: amount ? `−${formatUsdc(amount)} USDC` : "Bought" };
    case "refused":
      return { tone, text: "Refused" };
    case "held":
      return { tone, text: "Held back" };
    default:
      return null;
  }
}

/** A public agent page has no plan data, so the agent's Scout comes from its handle: the same every visit. */
export function publicActor(handle: string): Actor {
  let hash = 2_166_136_261;
  for (const char of handle) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16_777_619);
  return ACTORS[(hash >>> 0) % ACTORS.length] ?? "a";
}
