import { useRef, useState, useSyncExternalStore } from "react";

const POSTER = "/agents/scouts-handover-poster.jpg";
const CAPTION = "Scout A hands the plan to Scout B in the Stock Mall: the glow follows whichever agent the plan trusts.";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function motionQuery(): MediaQueryList | null {
  return typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(REDUCED_MOTION) : null;
}

function subscribeToMotion(onChange: () => void): () => void {
  const query = motionQuery();
  if (!query) return () => undefined;
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function prefersReducedMotion(): boolean {
  return motionQuery()?.matches ?? false;
}

/** The handover loop with a pause control, since it plays on its own for longer than five seconds (WCAG 2.2.2). */
function HandoverLoop() {
  const videoRef = useRef<HTMLVideoElement>(null);
  // Media starts paused and autoplay can be refused, so offer Play until the video reports that it is playing.
  const [isPaused, setIsPaused] = useState(true);

  function handleToggle() {
    const video = videoRef.current;
    if (!video) return;
    if (!isPaused) {
      video.pause();
      setIsPaused(true);
      return;
    }
    // The browser may refuse to resume (an autoplay policy); the control then keeps offering Play.
    video.play().then(
      () => setIsPaused(false),
      () => setIsPaused(true),
    );
  }

  return (
    <div className="scouts-showcase-frame">
      <video
        ref={videoRef}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        poster={POSTER}
        width={1920}
        height={1080}
        aria-hidden="true"
        onPause={() => setIsPaused(true)}
        onPlay={() => setIsPaused(false)}
      >
        <source src="/agents/scouts-handover.webm" type="video/webm" />
        <source src="/agents/scouts-handover.mp4" type="video/mp4" />
      </video>
      <button type="button" className="showcase-toggle" onClick={handleToggle}>
        {isPaused ? "Play animation" : "Pause animation"}
      </button>
    </div>
  );
}

/** The Blender-rendered mascots acting out a handover, as a silent loop (a still for reduced motion). */
export function ScoutsShowcase() {
  const isStill = useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false);
  return (
    <figure className="scouts-showcase" aria-label={CAPTION}>
      {isStill ? <img src={POSTER} alt="Scout A and Scout B wave in the Stock Mall" width={1920} height={1080} /> : <HandoverLoop />}
      <figcaption>{CAPTION}</figcaption>
    </figure>
  );
}
