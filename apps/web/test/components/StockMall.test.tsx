import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StockMall } from "../../src/components/StockMall";
import type { MallBeat, Stage } from "../../src/lib/mallScript";
import type { CreateMallEngine, MallEngine } from "../../src/mall/types";

const STAGE: Stage = { holder: "a", revoked: false };
const CAST = ["a", "b"] as const;

function beat(key: string, label: string): MallBeat {
  return { key, label, at: Number(key.replace(/\D/g, "")) || 0, kind: "buy", actor: "a", note: { tone: "spent", amount: "5000000" } };
}

const ONE = beat("b1", "@atlas bought 0.05 TSLAc");
const TWO = beat("b2", "@atlas was refused");
const THREE = beat("b3", "@bolt held back");

/** A stand-in for the WebGL mall: records what it was asked to act out; each beat finishes when the test says so. */
function fakeEngine() {
  const played: MallBeat[] = [];
  const pending: (() => void)[] = [];
  const engine: MallEngine = {
    play: vi.fn((b: MallBeat) => {
      played.push(b);
      return new Promise<void>((resolve) => pending.push(resolve));
    }),
    setStage: vi.fn(),
    setBuys: vi.fn(),
    setPaused: vi.fn(),
    wait: vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 0))),
    dispose: vi.fn(),
  };
  const create = vi.fn<CreateMallEngine>(async () => engine);
  return {
    engine,
    create,
    played,
    /** Finishes the beat now playing. */
    async finish() {
      await act(async () => {
        pending.shift()?.();
        await Promise.resolve();
      });
    },
  };
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StockMall", () => {
  it("acts out the newest beats on arrival and announces each one", async () => {
    const mall = fakeEngine();
    render(<StockMall label="Your plan in the Stock Mall" mode="live" beats={[ONE, TWO, THREE]} replay={2} stage={STAGE} cast={CAST} createEngine={mall.create} />);

    expect(await screen.findByText("@atlas was refused")).toBeTruthy();
    expect(mall.played).toEqual([TWO]);
    expect(screen.getByText("@atlas was refused").getAttribute("aria-live")).toBe("polite");
    await mall.finish();
    expect(await screen.findByText("@bolt held back")).toBeTruthy();
    await mall.finish();
    await waitFor(() => expect(mall.engine.setStage).toHaveBeenCalledWith(STAGE));
    expect(mall.played).toEqual([TWO, THREE]);
  });

  it("plays only beats it has not played before when the statement refreshes", async () => {
    const mall = fakeEngine();
    const props = { label: "Your plan", mode: "live" as const, replay: 1, stage: STAGE, cast: CAST, createEngine: mall.create };
    const { rerender } = render(<StockMall {...props} beats={[ONE]} />);
    await screen.findByText(ONE.label);
    await mall.finish();

    rerender(<StockMall {...props} beats={[ONE, TWO]} />);
    rerender(<StockMall {...props} beats={[ONE, TWO]} />);
    await screen.findByText(TWO.label);
    await mall.finish();
    expect(mall.played).toEqual([ONE, TWO]);
  });

  it("loops a demo story without announcing it, resting between rounds", async () => {
    const mall = fakeEngine();
    render(<StockMall label="Demo" mode="loop" beats={[ONE, TWO]} stage={STAGE} cast={CAST} createEngine={mall.create} />);
    const caption = await screen.findByText(ONE.label);
    expect(caption.getAttribute("aria-live")).toBe("off");
    await mall.finish();
    await mall.finish();
    await waitFor(() => expect(mall.played).toEqual([ONE, TWO, ONE]));
    expect(mall.engine.wait).toHaveBeenCalled();
  });

  it("can be paused and played again (WCAG 2.2.2)", async () => {
    const mall = fakeEngine();
    const user = userEvent.setup();
    render(<StockMall label="Demo" mode="loop" beats={[ONE]} stage={STAGE} cast={CAST} createEngine={mall.create} />);

    await user.click(await screen.findByRole("button", { name: "Pause the mall" }));
    expect(mall.engine.setPaused).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole("button", { name: "Play the mall" }));
    expect(mall.engine.setPaused).toHaveBeenLastCalledWith(false);
  });

  it("shows the still fallback instead of motion when the visitor prefers reduced motion", () => {
    stubReducedMotion(true);
    const mall = fakeEngine();
    render(<StockMall label="Demo" mode="loop" beats={[ONE]} stage={STAGE} cast={CAST} createEngine={mall.create} fallback={<p>still mall</p>} />);
    expect(screen.getByText("still mall")).toBeTruthy();
    expect(mall.create).not.toHaveBeenCalled();
  });

  it("falls back when the browser cannot draw the mall", async () => {
    const failing = vi.fn<CreateMallEngine>(async () => {
      throw new Error("WebGL unavailable");
    });
    render(<StockMall label="Demo" mode="loop" beats={[ONE]} stage={STAGE} cast={CAST} createEngine={failing} fallback={<p>still mall</p>} />);
    expect(await screen.findByText("still mall")).toBeTruthy();
  });

  it("falls back on its own where WebGL does not exist", async () => {
    render(<StockMall label="Demo" mode="loop" beats={[ONE]} stage={STAGE} cast={CAST} fallback={<p>still mall</p>} />);
    expect(await screen.findByText("still mall")).toBeTruthy();
  });

  it("hands over to the still fallback when a beat fails to play", async () => {
    const mall = fakeEngine();
    vi.mocked(mall.engine.play).mockRejectedValueOnce(new Error("node missing"));
    render(<StockMall label="Demo" mode="loop" beats={[ONE, TWO]} stage={STAGE} cast={CAST} createEngine={mall.create} fallback={<p>still mall</p>} />);

    expect(await screen.findByText("still mall")).toBeTruthy();
    expect(mall.engine.dispose).toHaveBeenCalledTimes(1);
    expect(mall.engine.play).toHaveBeenCalledTimes(1);
  });

  it("falls back instead of stalling the queue when a live beat fails", async () => {
    const mall = fakeEngine();
    vi.mocked(mall.engine.play).mockRejectedValueOnce(new Error("node missing"));
    render(<StockMall label="Plan" mode="live" beats={[ONE, TWO]} replay={2} stage={STAGE} cast={CAST} createEngine={mall.create} fallback={<p>still mall</p>} />);

    expect(await screen.findByText("still mall")).toBeTruthy();
    expect(mall.played).toEqual([]);
    expect(mall.engine.play).toHaveBeenCalledTimes(1);
  });

  it("falls back when the GPU drops the drawing context", async () => {
    const mall = fakeEngine();
    const { container } = render(<StockMall label="Demo" mode="live" beats={[]} stage={STAGE} cast={CAST} createEngine={mall.create} idleCaption="Waiting" fallback={<p>still mall</p>} />);
    await screen.findByRole("button", { name: "Pause the mall" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Pause the mall" }).hasAttribute("disabled")).toBe(false));

    act(() => {
      container.querySelector("canvas")?.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(await screen.findByText("still mall")).toBeTruthy();
    expect(mall.engine.dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes an engine that arrives after the GPU dropped the context mid-load", async () => {
    const mall = fakeEngine();
    let arrive: (engine: MallEngine) => void = () => undefined;
    const slow = vi.fn<CreateMallEngine>(() => new Promise<MallEngine>((resolve) => (arrive = resolve)));
    const { container } = render(<StockMall label="Demo" mode="live" beats={[]} stage={STAGE} cast={CAST} createEngine={slow} fallback={<p>still mall</p>} />);
    await waitFor(() => expect(slow).toHaveBeenCalled());

    act(() => {
      container.querySelector("canvas")?.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(await screen.findByText("still mall")).toBeTruthy();
    await act(async () => {
      arrive(mall.engine);
      await Promise.resolve();
    });

    expect(mall.engine.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByText("still mall")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause the mall" })).toBeNull();
  });

  it("shuts the mall down when it leaves the page", async () => {
    const mall = fakeEngine();
    const { unmount } = render(<StockMall label="Demo" mode="live" beats={[]} stage={STAGE} cast={CAST} createEngine={mall.create} idleCaption="Waiting" />);
    expect(await screen.findByText("Waiting")).toBeTruthy();
    expect(screen.getByRole("figure", { name: "Demo" })).toBeTruthy();
    unmount();
    expect(mall.engine.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("StockMall ledger and inspector", () => {
  const LEDGER = { scouts: { a: { name: "@atlas", isAgent: true }, b: { name: "@bolt", isAgent: false } } };
  const trades = () => within(screen.getByRole("list", { name: "Trades" })).getAllByRole("listitem");

  it("opens on the history, adds each beat as the mall starts acting it out, and counts the history's buys", async () => {
    const mall = fakeEngine();
    render(<StockMall label="Plan" mode="live" beats={[ONE, TWO, THREE]} replay={1} stage={STAGE} cast={CAST} createEngine={mall.create} ledger={LEDGER} />);
    await screen.findByText(THREE.label, { selector: ".stock-mall-caption" });
    expect(trades()).toHaveLength(3);
    expect(mall.engine.setBuys).toHaveBeenCalledWith([ONE, TWO]);
  });

  it("acts out and lists a beat that lands while the mall is still loading", async () => {
    const mall = fakeEngine();
    let open: (engine: MallEngine) => void = () => undefined;
    const create = vi.fn<CreateMallEngine>(() => new Promise<MallEngine>((resolve) => (open = resolve)));
    const props = { label: "Plan", mode: "live" as const, replay: 1, stage: STAGE, cast: CAST, createEngine: create, ledger: LEDGER };
    const { rerender } = render(<StockMall {...props} beats={[ONE, TWO]} />);
    rerender(<StockMall {...props} beats={[ONE, TWO, THREE]} />);
    await act(async () => open(mall.engine));
    await screen.findByText(TWO.label, { selector: ".stock-mall-caption" });
    await mall.finish();
    await screen.findByText(THREE.label, { selector: ".stock-mall-caption" });
    expect(mall.played).toEqual([TWO, THREE]);
    expect(trades()).toHaveLength(3);
  });

  it("starts a demo round with an empty ledger and no shop counts", async () => {
    const mall = fakeEngine();
    render(<StockMall label="Demo" mode="loop" beats={[ONE, TWO]} stage={STAGE} cast={CAST} createEngine={mall.create} ledger={LEDGER} />);
    await screen.findByText(ONE.label, { selector: ".stock-mall-caption" });
    expect(trades()).toHaveLength(1);
    expect(mall.engine.setBuys).toHaveBeenCalledWith([]);
  });

  it("opens the inspector for whatever the viewer clicks in the mall", async () => {
    const mall = fakeEngine();
    render(<StockMall label="Plan" mode="live" beats={[ONE]} stage={STAGE} cast={CAST} createEngine={mall.create} ledger={LEDGER} />);
    await screen.findByText(ONE.label, { selector: ".stock-mall-caption" });
    const onPick = mall.create.mock.calls[0]?.[1].onPick;
    act(() => onPick?.({ kind: "scout", actor: "b" }));
    expect(screen.getByRole("region", { name: "@bolt" }).textContent).toContain("Not the plan's agent");
  });

  it("lists the whole story beside the still fallback", () => {
    stubReducedMotion(true);
    const mall = fakeEngine();
    render(<StockMall label="Plan" mode="live" beats={[ONE, TWO, THREE]} stage={STAGE} cast={CAST} createEngine={mall.create} fallback={<p>still mall</p>} ledger={LEDGER} />);
    expect(screen.getByText("still mall")).toBeTruthy();
    expect(trades()).toHaveLength(3);
  });
});
