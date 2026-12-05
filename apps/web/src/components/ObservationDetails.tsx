import type { ObservationView } from "@agent-bank/sdk";
import { formatDuration } from "../lib/format";

type Props = {
  readonly observation: ObservationView;
  /** Open by default (skips), collapsed for requests that went ahead. */
  readonly isOpen: boolean;
};

export function ObservationDetails({ observation, isOpen }: Props) {
  const isFixture = observation.source === "fixture";
  const isStale = observation.sourceAgeSec > observation.maxSourceAgeSec;
  return (
    <details className="observation" open={isOpen}>
      <summary>
        Market data: <strong>{isFixture ? "fixture" : "live"}</strong> · {observation.symbol} · decision {observation.decision}
        {/* Visible while collapsed: a spend that only ran because the session check was lifted must say so. */}
        {observation.sessionOverride ? <span className="override-inline"> · rehearsal override</span> : null}
      </summary>
      <div className="observation-tags">
        {isFixture ? (
          <p className="fixture-label">
            <span className="eyebrow">Fixture</span> {observation.fixtureLabel ?? "unlabelled fixture"}
          </p>
        ) : null}
        {observation.sessionOverride ? <p className="override-tag">Rehearsal: market-session override</p> : null}
      </div>
      <dl className="facts facts-compact">
        <div>
          <dt>Source</dt>
          <dd>{isFixture ? "Fixture (not live market data)" : "Live feed"}</dd>
        </div>
        <div>
          <dt>Price</dt>
          <dd>{`${observation.priceDisplay} · round ${observation.roundId}`}</dd>
        </div>
        <div>
          <dt>Source age</dt>
          <dd className={isStale ? "text-warning" : undefined}>
            {`${formatDuration(observation.sourceAgeSec)} (max ${formatDuration(observation.maxSourceAgeSec)})`}
          </dd>
        </div>
        {observation.paused ? (
          <div>
            <dt>Feed</dt>
            <dd className="text-warning">Paused</dd>
          </div>
        ) : null}
      </dl>
      {observation.reasons.length > 0 ? (
        <ul className="reasons">
          {observation.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}
