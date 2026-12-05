import type { AgentRef, MandateEvent, PendingAction, PlanView, ReceiptView, RequestStatus, RequestView, Statement } from "@agent-bank/sdk";

// Pure view logic for the dashboard: chips, labels, ordering and "is anything still pending".

export type Tone = "success" | "danger" | "warning" | "pending" | "neutral";

export interface Chip {
  readonly label: string;
  readonly tone: Tone;
}

const PENDING_REQUEST_STATUSES: ReadonlySet<RequestStatus> = new Set(["received", "submitted", "pending_reconciliation"]);
const OPEN_ACTION_STATUSES: ReadonlySet<PendingAction["status"]> = new Set(["prepared", "submitted"]);

export function requestChip(status: RequestStatus): Chip {
  switch (status) {
    case "confirmed":
      return { label: "Confirmed", tone: "success" };
    case "refused":
      return { label: "Refused", tone: "danger" };
    case "skipped":
      return { label: "Skipped", tone: "warning" };
    case "reverted":
      return { label: "Reverted", tone: "danger" };
    default:
      return { label: "Pending", tone: "pending" };
  }
}

export function actionChip(status: PendingAction["status"]): Chip {
  switch (status) {
    case "confirmed":
      return { label: "Confirmed", tone: "success" };
    case "failed":
      return { label: "Failed", tone: "danger" };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral" };
    case "submitted":
      return { label: "Submitted · confirming", tone: "pending" };
    default:
      return { label: "Awaiting your signature", tone: "warning" };
  }
}

export function receiptChip(receipt: Pick<ReceiptView, "confirmed" | "superseded">): Chip {
  if (receipt.superseded) return { label: "Superseded", tone: "neutral" };
  return receipt.confirmed ? { label: "Confirmed", tone: "success" } : { label: "Confirming", tone: "pending" };
}

const BLOCKED_BY: Record<NonNullable<RequestView["blockedBy"]>, string> = {
  policy: "Plan policy",
  market_data: "Market data",
  simulation: "Contract simulation",
  chain: "Chain",
};

export function blockedByLabel(blockedBy: RequestView["blockedBy"]): string | null {
  return blockedBy ? BLOCKED_BY[blockedBy] : null;
}

const MANDATE_LABEL: Record<MandateEvent["kind"], string> = {
  created: "Plan created",
  replaced: "Agent handed over",
  revoked: "Plan revoked",
};

export function mandateLabel(kind: MandateEvent["kind"]): string {
  return MANDATE_LABEL[kind];
}

export function actionLabel(kind: PendingAction["kind"]): string {
  return kind === "handover" ? "Hand over to another agent" : "Revoke plan";
}

export function agentLabel(agent: AgentRef): string {
  return agent.handle ? `@${agent.handle}` : "Unregistered signer";
}

export function isOpenAction(action: PendingAction): boolean {
  return OPEN_ACTION_STATUSES.has(action.status);
}

export function newestFirst<T extends { readonly createdAt: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt);
}

export function byBlockDesc<T extends { readonly blockNumber: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const diff = BigInt(b.blockNumber) - BigInt(a.blockNumber);
    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
  });
}

/** True while the bank or chain still has to settle something the owner is watching. */
export function hasPendingWork(statement: Statement): boolean {
  return (
    statement.plans.some((plan) => plan.pendingActions.some(isOpenAction)) ||
    statement.requests.some((request) => PENDING_REQUEST_STATUSES.has(request.status)) ||
    statement.receipts.some((receipt) => !receipt.confirmed && !receipt.superseded) ||
    statement.mandateEvents.some((event) => !event.confirmed && !event.superseded)
  );
}

export interface Meter {
  /** Share of the weekly cap still available, 0..1. */
  readonly fractionLeft: number;
  readonly exhausted: boolean;
}

export function planMeter(plan: Pick<PlanView, "remaining" | "weeklyCap">): Meter {
  const cap = BigInt(plan.weeklyCap);
  const remaining = BigInt(plan.remaining);
  if (cap <= 0n) return { fractionLeft: 0, exhausted: true };
  const clamped = remaining < 0n ? 0n : remaining > cap ? cap : remaining;
  return { fractionLeft: Number((clamped * 10_000n) / cap) / 10_000, exhausted: clamped === 0n };
}
