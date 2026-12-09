import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScoutsShowcase } from "../../src/components/ScoutsShowcase";

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion"), media: query })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ScoutsShowcase", () => {
  it("plays the muted handover loop with WebM and MP4 sources and a caption", () => {
    stubReducedMotion(false);
    render(<ScoutsShowcase />);

    const figure = screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ });
    const video = figure.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.muted).toBe(true);
    expect(video?.autoplay).toBe(true);
    expect(video?.loop).toBe(true);
    expect(video?.getAttribute("poster")).toBe("/agents/scouts-handover-poster.jpg");
    const sources = Array.from(figure.querySelectorAll("source")).map((s) => [s.getAttribute("src"), s.getAttribute("type")]);
    expect(sources).toEqual([
      ["/agents/scouts-handover.webm", "video/webm"],
      ["/agents/scouts-handover.mp4", "video/mp4"],
    ]);
  });

  it("lets the visitor pause and resume the loop", async () => {
    stubReducedMotion(false);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ScoutsShowcase />);

    await user.click(screen.getByRole("button", { name: "Pause animation" }));
    expect(pause).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Play animation" }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "Pause animation" })).toBeTruthy();
  });

  it("stays paused when the browser refuses to resume playback", async () => {
    stubReducedMotion(false);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("NotAllowedError"));
    const user = userEvent.setup();
    render(<ScoutsShowcase />);

    await user.click(screen.getByRole("button", { name: "Pause animation" }));
    await user.click(screen.getByRole("button", { name: "Play animation" }));
    expect(await screen.findByRole("button", { name: "Play animation" })).toBeTruthy();
  });

  it("shows the still poster instead of motion when the visitor prefers reduced motion", () => {
    stubReducedMotion(true);
    render(<ScoutsShowcase />);

    const figure = screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ });
    expect(figure.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button", { name: /animation/ })).toBeNull();
    const still = screen.getByRole("img", { name: /Scout A and Scout B wave in the Stock Mall/ });
    expect(still.getAttribute("src")).toBe("/agents/scouts-handover-poster.jpg");
  });

  it("plays the loop when the browser cannot report a motion preference", () => {
    vi.stubGlobal("matchMedia", undefined);
    render(<ScoutsShowcase />);

    expect(screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ }).querySelector("video")).not.toBeNull();
  });
});
