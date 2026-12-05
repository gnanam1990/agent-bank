import type { PlanView } from "@agent-bank/sdk";
import type { ReactNode } from "react";
import { addressUrl } from "../lib/config";
import { formatDate, formatDateTime, formatRelative, formatUnits } from "../lib/format";
import { agentLabel, planMeter } from "../lib/timeline";
import { Address, Amount, ExplorerLink } from "./ui";

type Props = {
  readonly plan: PlanView;
  readonly now: number;
  readonly explorerUrl: string;
  /** Pending owner actions and the handover / revoke controls. */
  readonly children?: ReactNode;
};

function PlanMeter({ plan }: { readonly plan: PlanView }) {
  const decimals = plan.token.decimals;
  const remaining = formatUnits(plan.remaining, decimals);
  const cap = formatUnits(plan.weeklyCap, decimals);
  const meter = planMeter(plan);
  const percent = Math.round(meter.fractionLeft * 100);
  return (
    <div className="meter-block">
      <p className="eyebrow">Remaining of cap this week</p>
      <p className="meter-figure">{`${remaining} of ${cap} left`}</p>
      <p className="meter-unit">test USDC</p>
      <div
        className={`meter${meter.exhausted ? " meter-empty" : ""}`}
        role="meter"
        aria-label="Remaining weekly allowance"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${remaining} of ${cap} test USDC left`}
      >
        <span className="meter-fill" style={{ transform: `scaleX(${meter.fractionLeft})` }} />
      </div>
    </div>
  );
}

function PlanFacts({ plan, now, explorerUrl }: Omit<Props, "children">) {
  return (
    <dl className="facts">
      <div>
        <dt>Agent</dt>
        <dd>
          <span className="agent-handle">{agentLabel(plan.agent)}</span> <Address value={plan.agent.signer} />{" "}
          <span className="badge" title="Mandate version">{`v${plan.version}`}</span>
        </dd>
      </div>
      <div>
        <dt>Wallet balance</dt>
        <dd>
          <Amount base={plan.walletBalance} decimals={plan.token.decimals} />
        </dd>
      </div>
      <div>
        <dt>Payee</dt>
        <dd>
          <ExplorerLink href={addressUrl(explorerUrl, plan.payee)}>
            <Address value={plan.payee} />
          </ExplorerLink>
        </dd>
      </div>
      <div>
        <dt>Plan ends</dt>
        <dd>{formatDate(plan.expiry)}</dd>
      </div>
      <div>
        <dt>Data</dt>
        <dd className="muted">{`Block ${plan.sourceBlock} · read ${formatRelative(plan.readAt, now)}`}</dd>
      </div>
    </dl>
  );
}

export function PlanCard({ plan, now, explorerUrl, children }: Props) {
  const titleId = `plan-${plan.planId}-title`;
  return (
    <article className={`plan-card${plan.revoked ? " plan-revoked" : ""}`} aria-labelledby={titleId}>
      <header className="plan-head">
        <h3 id={titleId}>{`Plan #${plan.planId}`}</h3>
        <span className="muted small">{`${plan.stock.symbol} · simulated stock purchases`}</span>
        {plan.revoked ? <span className="chip chip-danger">Revoked</span> : <span className="chip chip-success">Active</span>}
      </header>
      {plan.revoked ? (
        <p className="revoked-note">This plan is revoked. The agent can no longer spend from it.</p>
      ) : (
        <PlanMeter plan={plan} />
      )}
      <p className="reset-line">
        <strong>{`Resets ${formatDateTime(plan.periodEnd)}`}</strong> <span className="muted">({formatRelative(plan.periodEnd, now)})</span>
      </p>
      <p className="muted small">Unspent allowance does not carry over.</p>
      <PlanFacts plan={plan} now={now} explorerUrl={explorerUrl} />
      {children}
    </article>
  );
}
