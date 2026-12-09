import { render, screen } from "@testing-library/react";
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

  it("shows the still poster instead of motion when the visitor prefers reduced motion", () => {
    stubReducedMotion(true);
    render(<ScoutsShowcase />);

    const figure = screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ });
    expect(figure.querySelector("video")).toBeNull();
    const still = screen.getByRole("img", { name: /Scout A and Scout B wave in the Stock Mall/ });
    expect(still.getAttribute("src")).toBe("/agents/scouts-handover-poster.jpg");
  });

  it("plays the loop when the browser cannot report a motion preference", () => {
    vi.stubGlobal("matchMedia", undefined);
    render(<ScoutsShowcase />);

    expect(screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ }).querySelector("video")).not.toBeNull();
  });
});
