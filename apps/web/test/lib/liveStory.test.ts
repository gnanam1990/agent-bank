import { describe, expect, it } from "vitest";
import { liveStory } from "../../src/lib/liveStory";
import { makePlan, makeStatement } from "../fixtures";

describe("liveStory", () => {
  it("has no story before the owner's first plan", () => {
    expect(liveStory(null)).toBeNull();
    expect(liveStory(makeStatement({ plans: [], requests: [], receipts: [] }))).toBeNull();
  });

  it("tells the newest live plan: its agent, its beats, its Scouts and its week", () => {
    const story = liveStory(makeStatement());
    expect(story?.plan.planId).toBe("1");
    expect(story?.handle).toBe("atlas");
    expect(story?.beats.length).toBeGreaterThan(0);
    expect(story?.stage).toEqual({ holder: "a", revoked: false });
    expect(story?.scouts.a?.isAgent).toBe(true);
  });

  it("passes over a revoked plan for a live one", () => {
    const story = liveStory(makeStatement({ plans: [makePlan({ planId: "2", revoked: true }), makePlan({ planId: "1" })], requests: [], receipts: [] }));
    expect(story?.plan.planId).toBe("1");
  });
});
