import type { PreparePlanInput } from "./api";
import { parseUsdcInput } from "./format";

export interface PlanFormValues {
  readonly agentHandle: string;
  readonly cap: string;
  readonly payee: string;
  readonly durationDays: string;
}

export const EMPTY_PLAN_FORM: PlanFormValues = { agentHandle: "", cap: "", payee: "", durationDays: "" };
export const MAX_DURATION_DAYS = 3650;

export type BuiltPlanInput = { readonly ok: true; readonly input: PreparePlanInput } | { readonly ok: false; readonly error: string };

/** Validate the create-plan form and build the POST /v1/plans/prepare body (cap in base units). */
export function buildPlanInput(form: PlanFormValues): BuiltPlanInput {
  if (!form.agentHandle) return { ok: false, error: "Choose an agent." };
  const cap = parseUsdcInput(form.cap);
  if (!cap.ok) return { ok: false, error: `Weekly cap: ${cap.error}` };
  const payee = form.payee.trim();
  if (payee && !/^0x[0-9a-fA-F]{40}$/.test(payee)) return { ok: false, error: "Payee must be a 0x address." };
  const days = form.durationDays.trim();
  const durationDays = days ? Number(days) : undefined;
  if (durationDays !== undefined && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > MAX_DURATION_DAYS)) {
    return { ok: false, error: `Duration must be a whole number of days from 1 to ${MAX_DURATION_DAYS}.` };
  }
  return {
    ok: true,
    input: {
      agentHandle: form.agentHandle,
      weeklyCap: cap.value,
      ...(payee ? { payee } : {}),
      ...(durationDays !== undefined ? { durationDays } : {}),
    },
  };
}
