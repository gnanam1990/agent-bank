import { describe, expect, it, vi } from "vitest";
import { Timeline, easeInOut } from "../../src/mall/timeline";

describe("Timeline", () => {
  it("drives a tween from 0 to 1 over its duration and then resolves", async () => {
    const timeline = new Timeline();
    const seen: number[] = [];
    const done = vi.fn();
    void timeline.tween(400, (t) => seen.push(t), (t) => t).then(done);

    timeline.tick(100);
    timeline.tick(100);
    expect(seen).toEqual([0.25, 0.5]);
    timeline.tick(100);
    timeline.tick(100);
    await Promise.resolve();
    expect(seen.at(-1)).toBe(1);
    expect(done).toHaveBeenCalledTimes(1);
    expect(timeline.busy).toBe(false);
  });

  it("stands still while paused, so a paused beat neither moves nor finishes", async () => {
    const timeline = new Timeline();
    const done = vi.fn();
    void timeline.wait(100).then(done);

    timeline.setPaused(true);
    timeline.tick(10_000);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    expect(timeline.now).toBe(0);

    timeline.setPaused(false);
    timeline.tick(100);
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("caps one frame's step so a background tab does not skip a whole beat", () => {
    const timeline = new Timeline();
    const seen: number[] = [];
    void timeline.tween(1000, (t) => seen.push(t), (t) => t);
    timeline.tick(30_000);
    expect(seen).toEqual([0.1]);
  });

  it("finishes every pending step at once when stopped, and later steps finish immediately", async () => {
    const timeline = new Timeline();
    const seen: number[] = [];
    const done = vi.fn();
    void timeline.tween(1000, (t) => seen.push(t), (t) => t).then(done);

    timeline.stop();
    await Promise.resolve();
    expect(seen).toEqual([1]);
    expect(done).toHaveBeenCalledTimes(1);

    const late = vi.fn();
    void timeline.wait(1000).then(late);
    await Promise.resolve();
    expect(late).toHaveBeenCalledTimes(1);
  });

  it("eases in and out symmetrically", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.25)).toBeCloseTo(1 - easeInOut(0.75));
  });
});
