import type { Statement } from "@agent-bank/sdk";
import { stockKey } from "../mall/shops";
import { formatUsdc, shortAddress } from "./format";
import { castAgents, namesOf, popFor, type Actor, type MallBeat, type Tone } from "./mallScript";

// The paper trail beside the Stock Mall: one ledger row per beat, and the figures the inspector shows for a Scout or
// a shop. Pure, so what the panel says is unit tested; it only reads beats and the bank's statement.

/** A plan week in USDC base units. */
export interface WeekFigures {
  readonly cap: string;
  readonly spent: string;
  readonly left: string;
}

export interface ScoutCard {
  /** "@handle", or the short signer address. */
  readonly name: string;
  /** True for the plan's current agent; a replaced agent can no longer spend. */
  readonly isAgent: boolean;
  /** The plan's week as the bank last read it; only on the current agent. */
  readonly week?: WeekFigures;
}

export interface LedgerRow {
  readonly key: string;
  /** Clock time for live rows, "#n" for the steps of a demo story. */
  readonly when: string;
  readonly who: string;
  readonly what: string;
  /** "−12.00 USDC" for money out; null when none moved. */
  readonly amount: string | null;
  /** "+0.0295 TSLAc" for the (simulated) stock a buy got. */
  readonly gain: string | null;
  readonly tone: Tone;
}

export interface ShopStats {
  readonly symbol: string;
  readonly buys: number;
  /** USDC base units spent at the shop. */
  readonly spent: string;
  readonly last: MallBeat | null;
}

export type Clock = "time" | "step";

/** Who each Scout plays: the latest signer cast as it, with the week's figures on the plan's current agent. */
export function scoutCards(statement: Statement, planId: string): Partial<Record<Actor, ScoutCard>> {
  const plan = statement.plans.find((p) => p.planId === planId);
  const names = namesOf(statement, planId);
  const current = plan?.agent.signer.toLowerCase();
  const cards: Partial<Record<Actor, ScoutCard>> = {};
  for (const [signer, actor] of castAgents(statement, planId)) {
    const name = names.get(signer) ?? shortAddress(signer);
    if (signer === current && plan) {
      cards[actor] = { name, isAgent: true, week: { cap: plan.weeklyCap, spent: plan.spentThisPeriod, left: plan.remaining } };
    } else if (!cards[actor]?.isAgent) {
      cards[actor] = { name, isAgent: false };
    }
  }
  return cards;
}

const WHAT: Record<MallBeat["kind"], string> = {
  arrive: "Plan created",
  buy: "Spent",
  refused: "Refused",
  skipped: "Held back",
  handover: "Handed over",
  revoked: "Revoked",
};

function stamp(beat: MallBeat, clock: Clock): string {
  if (clock === "step") return `#${beat.at}`;
  return new Date(beat.at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** One line of the ledger for a beat. */
export function ledgerRow(beat: MallBeat, names: Partial<Record<Actor, string>>, clock: Clock): LedgerRow {
  const name = (actor: Actor): string => names[actor] ?? `Scout ${actor.toUpperCase()}`;
  const who = beat.kind === "handover" ? `${name(beat.from)} → ${name(beat.to)}` : name(beat.actor);
  const fill = beat.kind === "handover" ? undefined : beat.fill;
  const pop = beat.note.tone === "spent" && beat.note.amount ? popFor(beat) : null;
  return {
    key: beat.key,
    when: stamp(beat, clock),
    who,
    what: fill ? `Bought ${fill.symbol}` : WHAT[beat.kind],
    amount: pop?.text ?? null,
    gain: fill ? `+${fill.display} ${fill.symbol}` : null,
    tone: beat.note.tone,
  };
}

/** Buys at one stock's shop: how many, how much, and the latest. */
export function shopStats(beats: readonly MallBeat[], symbol: string): ShopStats {
  const key = stockKey(symbol);
  const sales = beats.filter((b) => b.kind === "buy" && b.fill && stockKey(b.fill.symbol) === key);
  const spent = sales.reduce((sum, b) => sum + BigInt(b.note.amount ?? "0"), 0n);
  return { symbol, buys: sales.length, spent: spent.toString(), last: sales.at(-1) ?? null };
}

/** A demo story's week: what its beats so far spent against the cap. */
export function storyWeek(beats: readonly MallBeat[], cap: string): WeekFigures {
  const spent = beats.reduce((sum, b) => sum + (b.note.tone === "spent" ? BigInt(b.note.amount ?? "0") : 0n), 0n);
  const left = BigInt(cap) - spent;
  return { cap, spent: spent.toString(), left: (left > 0n ? left : 0n).toString() };
}

/** A Scout's latest beat, a handover it gave or took included. */
export function lastMove(beats: readonly MallBeat[], actor: Actor): MallBeat | null {
  const mine = beats.filter((b) => (b.kind === "handover" ? b.from === actor || b.to === actor : b.actor === actor));
  return mine.at(-1) ?? null;
}

/** Who holds a demo story's plan after these beats: the last Scout handed it, else the one it was made for. */
export function storyHolder(beats: readonly MallBeat[]): Actor | null {
  let holder: Actor | null = null;
  for (const beat of beats) {
    if (beat.kind === "arrive") holder = beat.actor;
    else if (beat.kind === "handover") holder = beat.to;
    else if (beat.kind === "revoked") holder = null;
  }
  return holder;
}

/** "12.00 USDC". */
export function usdc(base: string): string {
  return `${formatUsdc(base)} USDC`;
}
