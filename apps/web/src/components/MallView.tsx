import type { Statement } from "@agent-bank/sdk";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatUsdc, shortAddress } from "../lib/format";
import { idleCaptionOf, liveStory, MALL_CAST, openMallCaption, type LiveStory } from "../lib/liveStory";
import type { MallBeat, Stage } from "../lib/mallScript";
import { StockMall } from "./StockMall";

// The owner dashboard as one full-screen Stock Mall: the agents act the plan out in the middle, the plan's week and
// the ledger float over the scene, and the owner tools slide in from the side.

type Props = {
  readonly statement: Statement | null;
  readonly error: string | null;
  /** "Updated 3 s ago · refreshing every 15 s". */
  readonly freshness: string;
  readonly onRefresh: () => void;
  readonly onListView: () => void;
  /** Plans, forms, agents, history and webhooks: everything the list view shows. */
  readonly tools: ReactNode;
};

const NO_BEATS: readonly MallBeat[] = [];
const OPEN_MALL: Stage = { holder: null, revoked: false };

/**
 * The browser's full-screen mode, where it offers one. It takes the whole page rather than the mall alone: the status
 * dock that reports a failed action lives outside the mall, and a full-screen mall would hide it.
 */
function useFullScreen() {
  const [isOn, setIsOn] = useState(false);
  useEffect(() => {
    const sync = (): void => setIsOn(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const canUse = typeof document !== "undefined" && document.fullscreenEnabled === true;
  const toggle = (): void => {
    // A refused request (no user gesture, a policy) leaves the page as it was: there is nothing else to undo.
    const step = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    void step.catch(() => undefined);
  };
  return { canUse, isOn, toggle };
}

function PlanHud({ story, freshness }: { readonly story: LiveStory; readonly freshness: string }) {
  const { plan } = story;
  const cap = BigInt(plan.weeklyCap);
  const spentShare = cap > 0n ? Number((BigInt(plan.spentThisPeriod) * 100n) / cap) : 0;
  const agent = story.handle ? `@${story.handle}` : shortAddress(plan.agent.signer);
  return (
    <div className="mall-hud-card" role="group" aria-label={`Plan #${plan.planId}`}>
      <p className="mall-hud-eyebrow">
        Plan #{plan.planId} · {plan.revoked ? "Revoked" : "Active"}
      </p>
      <p className="mall-hud-agent">
        {agent} <span>{plan.revoked ? "held the plan" : "holds the plan"}</span>
      </p>
      <div className="mall-hud-meter" aria-hidden="true">
        <span style={{ width: `${Math.min(spentShare, 100)}%` }} />
      </div>
      <p className="mall-hud-left">
        {formatUsdc(plan.remaining)} of {formatUsdc(plan.weeklyCap)} USDC left this week
      </p>
      <p className="mall-hud-fresh">{freshness}</p>
    </div>
  );
}

function NoticeHud({
  label,
  text,
  freshness,
}: {
  readonly label: string;
  readonly text: string;
  readonly freshness: string;
}) {
  return (
    <div className="mall-hud-card" role="group" aria-label={label}>
      <p className="mall-hud-eyebrow">{label}</p>
      <p className="mall-hud-left">{text}</p>
      <p className="mall-hud-fresh">{freshness}</p>
    </div>
  );
}

function EmptyHud({ freshness }: { readonly freshness: string }) {
  return (
    <div className="mall-hud-card" role="group" aria-label="No plan yet">
      <p className="mall-hud-eyebrow">No plan yet</p>
      <p className="mall-hud-agent">The mall opens for your agent once it holds a plan.</p>
      <p className="mall-hud-left">Open Owner tools to register an agent and create a plan with a weekly cap.</p>
      <p className="mall-hud-fresh">{freshness}</p>
    </div>
  );
}

/** "No plan yet" only once a statement says so: before it arrives, or when it fails, the plans may well exist. */
function HudFor({
  statement,
  story,
  error,
  freshness,
}: {
  readonly statement: Statement | null;
  readonly story: LiveStory | null;
  readonly error: string | null;
  readonly freshness: string;
}) {
  if (story) return <PlanHud story={story} freshness={freshness} />;
  if (!statement) {
    return error ? (
      <NoticeHud
        label="Plans unavailable"
        text="The bank could not be reached. Your plans are safe on chain; Refresh to try again."
        freshness={freshness}
      />
    ) : (
      <NoticeHud label="Loading your plans" text="Reading your plans from the bank…" freshness={freshness} />
    );
  }
  if (statement.plans.length === 0) return <EmptyHud freshness={freshness} />;
  return <NoticeHud label="Plan details" text="Open Owner tools to see your plans." freshness={freshness} />;
}

export function MallView({ statement, error, freshness, onRefresh, onListView, tools }: Props) {
  const story = useMemo(() => liveStory(statement), [statement]);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [isLedgerOpen, setIsLedgerOpen] = useState(true);
  const wasToolsOpen = useRef(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const toolsPanel = useRef<HTMLElement>(null);
  const fullScreen = useFullScreen();

  // Opening the tools moves focus into them. Closing hands focus back to the button, but only after React has committed
  // the close: until then the button is still inside the inert scene, where a browser will not focus it.
  useEffect(() => {
    if (!isToolsOpen) {
      if (wasToolsOpen.current) toolsButton.current?.focus();
      wasToolsOpen.current = false;
      return;
    }
    wasToolsOpen.current = true;
    toolsPanel.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      // A field that handles Escape itself (clearing a value, closing its own list) keeps the drawer open.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setIsToolsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isToolsOpen]);

  return (
    <section className="mall-view" aria-label="Stock Mall">
      <h1 className="visually-hidden">Stock Allowance: owner dashboard</h1>
      {/* While the drawer is open it covers the scene and the controls, so they leave the tab order. */}
      <div className="mall-scene" inert={isToolsOpen}>
        {story ? (
          <StockMall
            key={story.plan.planId}
            variant="immersive"
            showLedger={isLedgerOpen}
            label={`Plan #${story.plan.planId} in the Stock Mall`}
            mode="live"
            beats={story.beats}
            stage={story.stage}
            cast={MALL_CAST}
            ledger={{ scouts: story.scouts }}
            idleCaption={idleCaptionOf(story)}
          />
        ) : (
          <StockMall
            key="no-plan"
            variant="immersive"
            label="The Stock Mall"
            mode="live"
            beats={NO_BEATS}
            stage={OPEN_MALL}
            cast={MALL_CAST}
            idleCaption={openMallCaption(statement, error)}
          />
        )}
        <div className="mall-hud">
          {error ? (
            <p className="banner-error mall-banner" role="alert">
              {error}
            </p>
          ) : null}
          <HudFor statement={statement} story={story} error={error} freshness={freshness} />
          <div className="mall-hud-controls" role="group" aria-label="Mall controls">
            <button
              type="button"
              className="mall-hud-btn is-primary"
              ref={toolsButton}
              aria-expanded={isToolsOpen}
              aria-controls="owner-tools"
              onClick={() => setIsToolsOpen((open) => !open)}
            >
              Owner tools
            </button>
            {story ? (
              <button
                type="button"
                className="mall-hud-btn"
                aria-expanded={isLedgerOpen}
                onClick={() => setIsLedgerOpen((open) => !open)}
              >
                Ledger
              </button>
            ) : null}
            <button type="button" className="mall-hud-btn" onClick={onRefresh}>
              Refresh
            </button>
            {fullScreen.canUse ? (
              <button type="button" className="mall-hud-btn" onClick={fullScreen.toggle}>
                {fullScreen.isOn ? "Exit full screen" : "Full screen"}
              </button>
            ) : null}
            <button type="button" className="mall-hud-btn" onClick={onListView}>
              List view
            </button>
          </div>
        </div>
      </div>
      <section
        id="owner-tools"
        className="mall-tools"
        aria-labelledby="owner-tools-title"
        hidden={!isToolsOpen}
        tabIndex={-1}
        ref={toolsPanel}
      >
        <div className="mall-tools-head">
          <h2 id="owner-tools-title">Owner tools</h2>
          <button type="button" className="btn-ghost btn-small" onClick={() => setIsToolsOpen(false)}>
            Close
          </button>
        </div>
        {tools}
      </section>
    </section>
  );
}
