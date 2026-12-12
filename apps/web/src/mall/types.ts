import type { Actor, MallBeat, Stage } from "../lib/mallScript";

/** A running Stock Mall scene. Every promise settles on mall time, so pausing the mall pauses the beat. */
export interface MallEngine {
  /** Acts one beat out; settles when the Scouts are back in place. */
  play(beat: MallBeat): Promise<void>;
  /** Puts the glow and the lights where the plan now stands, without a beat. */
  setStage(stage: Stage): void;
  /** Shows these beats' buys as the shops' buy counts, replacing the counts shown, without acting them out. */
  setBuys(beats: readonly MallBeat[]): void;
  setPaused(paused: boolean): void;
  /** Waits on mall time (a pause between demo loops). */
  wait(ms: number): Promise<void>;
  dispose(): void;
}

/** What a click in the mall landed on. */
export type MallPick = { readonly kind: "scout"; readonly actor: Actor } | { readonly kind: "shop"; readonly symbol: string };

export interface MallEngineOptions {
  /** The Scouts in the mall: both for a plan, a single one on an agent's public page. */
  readonly cast: readonly Actor[];
  readonly stage: Stage;
  /** Continue the story clock for captions and receipts visible below the canvas. */
  readonly advanceOffscreen?: boolean;
  /** Called when the viewer clicks a Scout or a shop. */
  readonly onPick?: (pick: MallPick) => void;
}

export type CreateMallEngine = (canvas: HTMLCanvasElement, options: MallEngineOptions) => Promise<MallEngine>;
