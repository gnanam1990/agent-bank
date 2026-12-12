import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { storyHolder, storyWeek } from "../lib/mallLedger";
import type { MallEngine } from "../mall/types";
import { checkRequest, steps } from "./story";
import proof from "./plan.json";
import "./replay.css";

const explorer = "https://sepolia.basescan.org";
const repo = "https://github.com/gnanam1990/agent-bank";
const beats = steps.map(s => s.beat);
const poster = `${import.meta.env.BASE_URL}agents/scouts-handover-poster.jpg`;

function Sandbox() {
  const [amount, setAmount] = useState(10);
  const [stale, setStale] = useState(false);
  const [old, setOld] = useState(false);
  return <section className="sandbox">
    <div><small>Local simulation · no transactions</small><h2>Try the handover</h2>
      <p>After Scout A spends 12, what can the next agent request?</p></div>
    <div>
      <label>Request <b>{amount} test USDC</b>
        <input aria-label="Request amount" type="range" min="1" max="20" value={amount} onChange={e => setAmount(Number(e.target.value))}/>
      </label>
      <div className="checks">
        <label><input type="checkbox" checked={stale} onChange={e => setStale(e.target.checked)}/> Stale price</label>
        <label><input type="checkbox" checked={old} onChange={e => setOld(e.target.checked)}/> Use Scout A’s key</label>
      </div>
      <output>{checkRequest(amount, stale, old)}</output>
    </div>
  </section>;
}

export function Replay() {
  const still = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<MallEngine | null>(null);
  const [fallback, setFallback] = useState(false);
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(still);
  const [finished, setFinished] = useState(false);
  const [run, setRun] = useState(0);
  const current = steps[step]!;
  const played = beats.slice(0, step + 1);
  const left = Number(storyWeek(played, "20000000").left) / 1e6;
  const holder = storyHolder(played)?.toUpperCase();
  const receipt = current.receipt === undefined ? null : proof.receipts[current.receipt];
  const staticMode = still || fallback;
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
    engine.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    const target = canvas.current;
    if (staticMode || !target) return;
    let stopped = false;
    const fail = () => { if (!stopped) setFallback(true); };
    target.addEventListener("webglcontextlost", fail);
    async function play(surface: HTMLCanvasElement) {
      const { createMallEngine } = await import("../mall/engine");
      if (stopped) return;
      const scene = await createMallEngine(surface, { cast: ["a", "b"], advanceOffscreen: true, stage: { holder: "a", revoked: false } });
      if (stopped) return scene.dispose();
      engine.current = scene;
      scene.setPaused(pausedRef.current);
      for (const [index, beat] of beats.entries()) {
        if (stopped) return;
        setStep(index);
        await Promise.all([scene.play(beat), scene.wait(5000)]);
        if (stopped) return;
        await scene.wait(600);
      }
      if (!stopped) { scene.setPaused(true); setFinished(true); setPaused(true); }
    }
    void play(target).catch(fail);
    return () => {
      stopped = true;
      target.removeEventListener("webglcontextlost", fail);
      engine.current?.dispose();
      engine.current = null;
    };
  }, [staticMode, run]);

  useEffect(() => {
    if (!staticMode || paused) return;
    const timer = setTimeout(() => {
      if (step === steps.length - 1) { setFinished(true); setPaused(true); }
      else setStep(step + 1);
    }, 5600);
    return () => clearTimeout(timer);
  }, [staticMode, paused, step]);

  function restart() {
    setFinished(false);
    setStep(0);
    setPaused(false);
    setRun(n => n + 1);
  }
  return <div className="replay">
    <header><div className="bar"><strong><i/> Agent Bank</strong><span>Base Sepolia · Plan #2</span>
      <a href={`${import.meta.env.BASE_URL}Agent-Bank-Demo.mp4`}>Video ↗</a>
      <a href={repo}>GitHub ↗</a></div></header>
    <main id="main">
      <small>Stock Allowance &nbsp; / &nbsp; Agentic Stock Finance</small>
      <h1>Switch agents. <em>Keep the cap.</em></h1>
      <p>Replay one weekly allowance across two agents. Test USDC moved on Base Sepolia. All stock fills are simulated.</p>
      <div className="theatre">
        <div className="screen">
          <div className="film" style={{ backgroundImage: `url("${poster}")` }}>
            {!staticMode && <canvas key={run} ref={canvas} aria-hidden="true"/>}
          </div>
          <div className="controls">
            <button onClick={() => finished ? restart() : setPaused(!paused)}>
              {paused ? finished ? "Replay" : "Play" : "Pause"}</button>
            <button onClick={restart}>Restart</button>
            <span>Step {step + 1} / 7</span>
          </div>
          <div className="caption" aria-live="polite">
            <small>{receipt ? "Confirmed on Base Sepolia" : "Policy simulation · no transaction"}</small>
            <h2>{current.title}</h2><p>{current.beat.label}</p>
          </div>
        </div>
        <section className="tape">
          <div className="balance"><small>Remaining this week</small><div><b>{left}</b> / 20 test USDC</div>
            <div className="meter"><div style={{ width: left * 5 + "%" }}/></div>
            <p>Scout {holder} controls the plan</p></div>
          <h2>Plan history <span>9 Dec 2026</span></h2>
          <ol>{steps.map(({ title, receipt }, i) => {
            const tx = receipt === undefined ? null : proof.receipts[receipt];
            return <li key={title} aria-current={step === i ? "step" : undefined}>
              <b>{i + 1}</b><span>{title}</span>
              {tx ? <a href={`${explorer}/tx/${tx.hash}`} target="_blank" rel="noreferrer" aria-label={`View ${title} on BaseScan`}>Receipt ↗</a> : <span>Simulation</span>}
            </li>;
          })}</ol>
        </section>
      </div>
      <Sandbox/>
      <footer>TSLAc · <a href={`https://basescan.org/address/${proof.feed}`}>Base Mainnet NAV feed ↗</a> · Recorded NAV ${proof.nav} · Paper fills only
        <div><a href={`${explorer}/address/${proof.address}`}>Plan contract ↗</a> · <a href={`${repo}/blob/main/scripts/verify-replay.ts`}>Verify the replay ↗</a></div>
      </footer>
    </main>
  </div>;
}
