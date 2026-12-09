import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScoutsShowcase } from "../../src/components/ScoutsShowcase";

type Listener = () => void;

/** A matchMedia stub whose reduced-motion answer can change while the page is open. */
function stubReducedMotion(initial: boolean) {
  let reduce = initial;
  const listeners = new Set<Listener>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      get matches() {
        return reduce && query.includes("prefers-reduced-motion");
      },
      media: query,
      addEventListener: (_type: string, cb: Listener) => listeners.add(cb),
      removeEventListener: (_type: string, cb: Listener) => listeners.delete(cb),
    })),
  );
  return {
    listeners,
    set(next: boolean) {
      reduce = next;
      act(() => listeners.forEach((cb) => cb()));
    },
  };
}

function loop(): HTMLVideoElement {
  const video = screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ }).querySelector("video");
  if (!video) throw new Error("no video rendered");
  return video;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ScoutsShowcase", () => {
  it("plays the muted handover loop with WebM and MP4 sources and a caption", () => {
    stubReducedMotion(false);
    render(<ScoutsShowcase />);

    const video = loop();
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.getAttribute("poster")).toBe("/agents/scouts-handover-poster.jpg");
    const sources = Array.from(video.querySelectorAll("source")).map((s) => [s.getAttribute("src"), s.getAttribute("type")]);
    expect(sources).toEqual([
      ["/agents/scouts-handover.webm", "video/webm"],
      ["/agents/scouts-handover.mp4", "video/mp4"],
    ]);
  });

  it("offers Play until the video actually starts, since autoplay can be refused", () => {
    stubReducedMotion(false);
    render(<ScoutsShowcase />);

    expect(screen.getByRole("button", { name: "Play animation" })).toBeTruthy();
    fireEvent.play(loop());
    expect(screen.getByRole("button", { name: "Pause animation" })).toBeTruthy();
  });

  it("lets the visitor pause and resume the loop", async () => {
    stubReducedMotion(false);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ScoutsShowcase />);
    fireEvent.play(loop());

    await user.click(screen.getByRole("button", { name: "Pause animation" }));
    expect(pause).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Play animation" }));
    expect(play).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: "Pause animation" })).toBeTruthy();
  });

  it("stays on Play when the browser refuses to start playback", async () => {
    stubReducedMotion(false);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("NotAllowedError"));
    const user = userEvent.setup();
    render(<ScoutsShowcase />);

    await user.click(screen.getByRole("button", { name: "Play animation" }));
    expect(play).toHaveBeenCalledTimes(1);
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

  it("follows a motion preference changed while the page is open, and stops listening on unmount", () => {
    const media = stubReducedMotion(false);
    const { unmount } = render(<ScoutsShowcase />);
    expect(loop()).toBeTruthy();

    media.set(true);
    expect(screen.getByRole("img", { name: /Scout A and Scout B wave in the Stock Mall/ })).toBeTruthy();
    expect(screen.getByRole("figure", { name: /Scout A hands the plan to Scout B/ }).querySelector("video")).toBeNull();

    media.set(false);
    expect(loop()).toBeTruthy();

    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it("plays the loop when the browser cannot report a motion preference", () => {
    vi.stubGlobal("matchMedia", undefined);
    render(<ScoutsShowcase />);

    expect(loop()).toBeTruthy();
  });
});
