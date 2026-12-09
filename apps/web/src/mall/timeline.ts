// A pausable clock for the Stock Mall's choreography. Every move is a promise that settles on mall time, not wall time,
// so the Pause control freezes a beat mid-step and stopping the mall lets every pending step finish at once.

/** The longest step one frame may take: a tab coming back from the background resumes, it does not jump ahead. */
const MAX_STEP_MS = 100;

type Ease = (t: number) => number;

interface Task {
  readonly start: number;
  readonly duration: number;
  readonly update: (t: number) => void;
  readonly ease: Ease;
  readonly resolve: () => void;
}

export const linear: Ease = (t) => t;
export const easeInOut: Ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
export const easeOut: Ease = (t) => 1 - (1 - t) * (1 - t);

export class Timeline {
  private time = 0;
  private paused = false;
  private stopped = false;
  private readonly tasks = new Set<Task>();

  /** Milliseconds of mall time that have passed while not paused. */
  get now(): number {
    return this.time;
  }

  get busy(): boolean {
    return this.tasks.size > 0;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  /** Advances mall time by one frame and moves every running step. */
  tick(deltaMs: number): void {
    if (this.paused || this.stopped) return;
    this.time += Math.min(Math.max(deltaMs, 0), MAX_STEP_MS);
    for (const task of [...this.tasks]) {
      const progress = task.duration <= 0 ? 1 : Math.min((this.time - task.start) / task.duration, 1);
      task.update(task.ease(progress));
      if (progress >= 1) this.finish(task);
    }
  }

  /** Calls update with eased progress from 0 to 1 over the duration; settles when it reaches 1. */
  tween(durationMs: number, update: (t: number) => void, ease: Ease = easeInOut): Promise<void> {
    if (this.stopped) {
      update(1);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.tasks.add({ start: this.time, duration: durationMs, update, ease, resolve });
    });
  }

  wait(durationMs: number): Promise<void> {
    return this.tween(durationMs, () => undefined, linear);
  }

  /** Ends the mall: every running step jumps to its end, and any later step ends as soon as it starts. */
  stop(): void {
    this.stopped = true;
    for (const task of [...this.tasks]) {
      task.update(1);
      this.finish(task);
    }
  }

  private finish(task: Task): void {
    this.tasks.delete(task);
    task.resolve();
  }
}
