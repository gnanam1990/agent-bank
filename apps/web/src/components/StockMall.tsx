import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "../hooks/useReducedMotion";
import type { ScoutCard } from "../lib/mallLedger";
import { newBeats, type Actor, type MallBeat, type Stage } from "../lib/mallScript";
import type { CreateMallEngine, MallEngine, MallPick } from "../mall/types";
import { MallLedger } from "./MallLedger";
import { ScoutsShowcase } from "./ScoutsShowcase";

/** Rest between rounds of a looping demo, in mall time. */
const LOOP_REST_MS = 2500;
const DEFAULT_REPLAY = 2;

type Props = {
  /** Accessible name of the scene. */
  readonly label: string;
  /** "live" plays beats as they arrive and announces them; "loop" replays a demo story quietly. */
  readonly mode: "live" | "loop";
  readonly beats: readonly MallBeat[];
  readonly stage: Stage;
  readonly cast: readonly Actor[];
  /** Live mode: how many of the latest beats to act out when the mall first opens. */
  readonly replay?: number;
  /** Shown under the scene while no beat is playing. */
  readonly idleCaption?: string;
  /** Shown instead of the scene for reduced motion or a browser that cannot draw it. */
  readonly fallback?: ReactNode;
  readonly createEngine?: CreateMallEngine;
  /** Shows the trade ledger and the Scout and shop inspector beside the mall. */
  readonly ledger?: {
    readonly scouts: Partial<Record<Actor, ScoutCard>>;
    /** A demo story's weekly cap, when the week should be worked out from the beats so far. */
    readonly storyCap?: string;
  };
  /** "panel" frames the mall in the page; "immersive" lets it fill its container, the ledger floating over it. */
  readonly variant?: "panel" | "immersive";
  /** Immersive: whether the ledger floats over the mall or is put away. */
  readonly showLedger?: boolean;
};

/** Loads three.js and the mall only where WebGL exists, so tests and old browsers get the fallback. */
const loadMallEngine: CreateMallEngine = async (canvas, options) => {
  if (typeof globalThis.WebGL2RenderingContext === "undefined") throw new Error("WebGL 2 is not available");
  const { createMallEngine } = await import("../mall/engine");
  return createMallEngine(canvas, options);
};

type Status = "loading" | "ready" | "failed";

/** The agents' work, acted out by the Scouts in the 3D Stock Mall. */
/** Live mode opens on the plan's history, minus the latest beats it is about to act out. */
function historyOf(beats: readonly MallBeat[], replay: number): readonly MallBeat[] {
  return beats.slice(0, Math.max(beats.length - replay, 0));
}

export function StockMall({ label, mode, beats, stage, cast, replay = DEFAULT_REPLAY, idleCaption, fallback, createEngine = loadMallEngine, ledger, variant = "panel", showLedger = true }: Props) {
  const isStill = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<MallEngine | null>(null);
  const stageRef = useRef(stage);
  const seen = useRef<Set<string> | null>(null);
  const queue = useRef<readonly MallBeat[]>([]);
  const isDraining = useRef(false);
  const [engine, setEngine] = useState<MallEngine | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [caption, setCaption] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  /** The beats the ledger lists: the history, then each beat as the mall starts acting it out. */
  // One snapshot of the history for both the ledger and the play queue, so a beat that lands while the mall is still
  // loading is acted out and listed, never skipped by one and shown by the other.
  const [history] = useState<readonly MallBeat[]>(() => (mode === "live" ? historyOf(beats, replay) : []));
  const [played, setPlayed] = useState<readonly MallBeat[]>(history);
  const [pick, setPick] = useState<MallPick | null>(null);
  const castKey = cast.join(",");
  // Polls hand over a new stage object each time; only a real change should move the glow or the lights.
  const stageKey = `${stage.holder ?? "-"}:${stage.revoked}`;
  const beatsRef = useRef(beats);

  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);

  useEffect(() => {
    beatsRef.current = beats;
  }, [beats]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (isStill || !canvas) return;
    let isCancelled = false;
    // A lost GPU context leaves a frozen or blank canvas: show the still fallback instead.
    const handleLost = (): void => {
      // The context can drop while the assets are still loading: an engine that arrives afterwards is disposed.
      isCancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
      setEngine(null);
      setStatus("failed");
    };
    canvas.addEventListener("webglcontextlost", handleLost);
    setStatus("loading");
    createEngine(canvas, { cast: castKey.split(",") as Actor[], stage: stageRef.current, onPick: setPick }).then(
      (created) => {
        if (isCancelled) return created.dispose();
        engineRef.current = created;
        setEngine(created);
        setIsPaused(false);
        setStatus("ready");
      },
      () => {
        if (!isCancelled) setStatus("failed");
      },
    );
    return () => {
      isCancelled = true;
      canvas.removeEventListener("webglcontextlost", handleLost);
      engineRef.current?.dispose();
      engineRef.current = null;
      setEngine(null);
    };
  }, [isStill, castKey, createEngine]);

  /** Plays one beat; a beat that throws means the scene is broken, so the still fallback takes over. */
  async function act(current: MallEngine, beat: MallBeat): Promise<boolean> {
    setPlayed((list) => [...list, beat]);
    try {
      await current.play(beat);
      return engineRef.current === current;
    } catch {
      if (engineRef.current === current) {
        current.dispose();
        engineRef.current = null;
        setEngine(null);
        setStatus("failed");
      }
      return false;
    }
  }

  // Live: act out beats the mall has not played yet, one at a time, then settle on the plan's current stage.
  useEffect(() => {
    if (!engine || mode !== "live") return;
    if (seen.current === null) {
      seen.current = new Set(history.map((b) => b.key));
      engine.setBuys(history);
    }
    const known = seen.current;
    const fresh = newBeats(beats, known);
    fresh.forEach((b) => known.add(b.key));
    queue.current = [...queue.current, ...fresh];
    if (isDraining.current) return;
    isDraining.current = true;
    void (async () => {
      try {
        while (engineRef.current === engine && queue.current.length > 0) {
          const [next, ...rest] = queue.current;
          queue.current = rest;
          if (!next) break;
          setCaption(next.label);
          if (!(await act(engine, next))) return;
        }
        if (engineRef.current === engine) {
          setCaption(null);
          engine.setStage(stageRef.current);
        }
      } finally {
        isDraining.current = false;
      }
    })();
    // `act` only reads refs and state setters, so it is left out of the dependencies.
  }, [engine, beats, mode, history]);

  // Between beats, keep the glow and the lights where the plan stands.
  useEffect(() => {
    if (engine && mode === "live" && !isDraining.current) engine.setStage(stageRef.current);
  }, [engine, stageKey, mode]);

  // Loop: play the demo story round after round until the mall closes. A disposed engine resolves every step at
  // once, so the loop checks it is still the live engine after each await rather than spinning.
  useEffect(() => {
    if (!engine || mode !== "loop") return;
    let isRunning = true;
    const isLive = (): boolean => isRunning && engineRef.current === engine;
    void (async () => {
      while (isLive()) {
        engine.setStage(stageRef.current);
        engine.setBuys([]);
        setPlayed([]);
        for (const beat of beatsRef.current) {
          if (!isLive()) return;
          setCaption(beat.label);
          if (!(await act(engine, beat))) return;
        }
        if (!isLive()) return;
        await engine.wait(LOOP_REST_MS);
      }
    })();
    return () => {
      isRunning = false;
    };
    // `act` only reads refs and state setters; beats are read from a ref so a new array never starts a second loop.
  }, [engine, mode]);

  function handleToggle() {
    const next = !isPaused;
    engine?.setPaused(next);
    setIsPaused(next);
  }

  const isDrawn = !isStill && status !== "failed";
  // Without the 3D scene there is nothing to wait for: the ledger lists the whole story at once.
  const listed = isDrawn ? played : beats;
  const side = ledger ? (
    <MallLedger beats={listed} scouts={ledger.scouts} cast={cast} clock={mode === "live" ? "time" : "step"} storyCap={ledger.storyCap} pick={pick} onPick={setPick} />
  ) : null;

  const body = isDrawn ? (
    <figure className="stock-mall" aria-label={label}>
      <div className="stock-mall-stage">
        <canvas ref={canvasRef} className="stock-mall-canvas" aria-hidden="true" />
        {status === "loading" ? (
          <p className="stock-mall-loading" role="status">
            Opening the Stock Mall…
          </p>
        ) : null}
        <button type="button" className="showcase-toggle" onClick={handleToggle} disabled={status !== "ready"}>
          {isPaused ? "Play the mall" : "Pause the mall"}
        </button>
      </div>
      <figcaption>
        <span className="stock-mall-caption" aria-live={mode === "live" ? "polite" : "off"}>
          {caption ?? idleCaption ?? label}
        </span>
      </figcaption>
    </figure>
  ) : (
    <>{fallback ?? <ScoutsShowcase />}</>
  );

  if (variant === "immersive") {
    return (
      <div className={isDrawn ? "mall-immersive" : "mall-immersive is-still"}>
        {body}
        {showLedger ? side : null}
      </div>
    );
  }
  return side ? (
    <div className="stock-mall-wrap">
      <div className="stock-mall-grid">
        {body}
        {side}
      </div>
    </div>
  ) : (
    body
  );
}
