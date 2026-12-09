import type { Actor, MallBeat, Stage } from "../lib/mallScript";

/** A running Stock Mall scene. Every promise settles on mall time, so pausing the mall pauses the beat. */
export interface MallEngine {
  /** Acts one beat out; settles when the Scouts are back in place. */
  play(beat: MallBeat): Promise<void>;
  /** Puts the glow and the lights where the plan now stands, without a beat. */
  setStage(stage: Stage): void;
  setPaused(paused: boolean): void;
  /** Waits on mall time (a pause between demo loops). */
  wait(ms: number): Promise<void>;
  dispose(): void;
}

export interface MallEngineOptions {
  /** The Scouts in the mall: both for a plan, a single one on an agent's public page. */
  readonly cast: readonly Actor[];
  readonly stage: Stage;
}

export type CreateMallEngine = (canvas: HTMLCanvasElement, options: MallEngineOptions) => Promise<MallEngine>;
