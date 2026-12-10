import { useRef, type ReactNode } from "react";
import { lastMove, ledgerRow, shopStats, storyHolder, storyWeek, usdc, type Clock, type ScoutCard, type WeekFigures } from "../lib/mallLedger";
import type { Actor, MallBeat } from "../lib/mallScript";
import { stockKey } from "../mall/shops";
import type { MallPick } from "../mall/types";

// Beside the Stock Mall: the inspector for a Scout or a shop (opened by a click in the mall or a button here), and
// the ledger of every trade the mall has acted out, newest first.

type Props = {
  /** The beats so far, in story order. */
  readonly beats: readonly MallBeat[];
  readonly scouts: Partial<Record<Actor, ScoutCard>>;
  readonly cast: readonly Actor[];
  readonly clock: Clock;
  /** A demo story's weekly cap: the agent and the week then come from the beats so far. */
  readonly storyCap?: string | undefined;
  readonly pick: MallPick | null;
  readonly onPick: (pick: MallPick | null) => void;
};

function cardOf(actor: Actor, props: Props): ScoutCard {
  const name = props.scouts[actor]?.name ?? `Scout ${actor.toUpperCase()}`;
  if (props.storyCap === undefined) return props.scouts[actor] ?? { name, isAgent: false };
  const isAgent = storyHolder(props.beats) === actor;
  return isAgent ? { name, isAgent, week: storyWeek(props.beats, props.storyCap) } : { name, isAgent };
}

function Week({ week }: { readonly week: WeekFigures }) {
  return (
    <>
      <dt>Weekly cap</dt>
      <dd>{usdc(week.cap)}</dd>
      <dt>Spent this week</dt>
      <dd>{usdc(week.spent)}</dd>
      <dt>Left</dt>
      <dd>{usdc(week.left)}</dd>
    </>
  );
}

function Card({ title, onClose, children }: { readonly title: string; readonly onClose: () => void; readonly children: ReactNode }) {
  return (
    <section className="mall-inspector" aria-label={title}>
      <div className="mall-inspector-head">
        <h3>{title}</h3>
        <button type="button" className="mall-chip" aria-label={`Close ${title}`} onClick={onClose}>
          Close
        </button>
      </div>
      {children}
    </section>
  );
}

type PanelProps = { readonly props: Props; readonly onClose: () => void };

function ScoutPanel({ actor, props, onClose }: PanelProps & { readonly actor: Actor }) {
  const card = cardOf(actor, props);
  const last = lastMove(props.beats, actor);
  return (
    <Card title={card.name} onClose={onClose}>
      <p className="small muted">
        Scout {actor.toUpperCase()} · {card.isAgent ? "The plan's agent" : "Not the plan's agent: it cannot spend"}
      </p>
      <dl className="mall-facts">
        {card.week ? <Week week={card.week} /> : null}
        <dt>Last move</dt>
        <dd>{last ? last.label : "Nothing yet"}</dd>
      </dl>
    </Card>
  );
}

function ShopPanel({ symbol, props, onClose }: PanelProps & { readonly symbol: string }) {
  const stats = shopStats(props.beats, symbol);
  return (
    <Card title={`${symbol} shop`} onClose={onClose}>
      {stats.buys === 0 ? (
        <p className="small muted">No buys here yet.</p>
      ) : (
        <dl className="mall-facts">
          <dt>Buys</dt>
          <dd>{stats.buys}</dd>
          <dt>Spent here</dt>
          <dd>{usdc(stats.spent)}</dd>
          <dt>Last trade</dt>
          <dd>{stats.last?.label}</dd>
        </dl>
      )}
    </Card>
  );
}

/** The stocks bought so far, one entry per stock, in the order first bought. */
function soldSymbols(beats: readonly MallBeat[]): string[] {
  const symbols = new Map<string, string>();
  for (const beat of beats) {
    if (beat.kind !== "buy" || !beat.fill) continue;
    const key = stockKey(beat.fill.symbol);
    if (!symbols.has(key)) symbols.set(key, beat.fill.symbol);
  }
  return [...symbols.values()];
}

/** What a chip stands for, so focus can go back to it when its card closes. */
function pickKey(pick: MallPick): string {
  return pick.kind === "scout" ? `scout:${pick.actor}` : `shop:${stockKey(pick.symbol)}`;
}

function isPicked(pick: MallPick | null, target: MallPick): boolean {
  if (!pick) return false;
  if (pick.kind === "scout") return target.kind === "scout" && pick.actor === target.actor;
  return target.kind === "shop" && stockKey(pick.symbol) === stockKey(target.symbol);
}

export function MallLedger(props: Props) {
  const { beats, cast, clock, pick, onPick } = props;
  const names = Object.fromEntries(cast.map((actor) => [actor, cardOf(actor, props).name])) as Partial<Record<Actor, string>>;
  const rows = beats.map((beat) => ledgerRow(beat, names, clock)).reverse();
  const root = useRef<HTMLElement>(null);
  const toggle = (target: MallPick): void => onPick(isPicked(pick, target) ? null : target);
  // Closing a card removes its focused Close button: hand focus back to the chip for what it showed, or the ledger.
  const close = (): void => {
    const chip = pick ? root.current?.querySelector<HTMLElement>(`[data-pick="${pickKey(pick)}"]`) : null;
    onPick(null);
    (chip ?? root.current?.querySelector<HTMLElement>(".mall-ledger-title"))?.focus();
  };
  const inspecting = pick?.kind === "scout" ? names[pick.actor] : pick ? `${pick.symbol} shop` : null;

  return (
    <aside className="mall-ledger" aria-label="Stock Mall ledger" ref={root}>
      <p className="visually-hidden" role="status">
        {inspecting ? `Inspecting ${inspecting}` : ""}
      </p>
      <div className="mall-inspect-bar" role="group" aria-label="Inspect a Scout or a shop">
        {cast.map((actor) => (
          <button key={actor} type="button" className="mall-chip" data-pick={pickKey({ kind: "scout", actor })} aria-pressed={isPicked(pick, { kind: "scout", actor })} onClick={() => toggle({ kind: "scout", actor })}>
            {names[actor]}
          </button>
        ))}
        {soldSymbols(beats).map((symbol) => {
          const buys = shopStats(beats, symbol).buys;
          return (
            <button key={symbol} type="button" className="mall-chip" data-pick={pickKey({ kind: "shop", symbol })} aria-pressed={isPicked(pick, { kind: "shop", symbol })} onClick={() => toggle({ kind: "shop", symbol })}>
              {`${symbol} · ${buys} ${buys === 1 ? "buy" : "buys"}`}
            </button>
          );
        })}
      </div>
      {pick?.kind === "scout" ? <ScoutPanel actor={pick.actor} props={props} onClose={close} /> : null}
      {pick?.kind === "shop" ? <ShopPanel symbol={pick.symbol} props={props} onClose={close} /> : null}
      <h3 className="mall-ledger-title" tabIndex={-1}>
        Ledger
      </h3>
      {rows.length === 0 ? (
        <p className="small muted">No trades yet.</p>
      ) : (
        // Focusable so the keyboard can scroll older trades into view.
        <ol className="mall-ledger-rows" aria-label="Trades" tabIndex={0}>
          {rows.map((row) => (
            <li key={row.key} className={`mall-ledger-row tone-${row.tone}`}>
              <span className="mall-ledger-when">{row.when}</span>
              <span className="mall-ledger-who">{row.who}</span>
              <span className="mall-ledger-what">{row.what}</span>
              <span className="mall-ledger-money">
                {row.amount ? <span className="mall-out">{row.amount}</span> : null}
                {row.gain ? <span className="mall-in">{row.gain}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
