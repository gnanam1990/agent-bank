import type { MallBeat } from "../lib/mallScript";
import proof from "./plan.json";

function buy(actor: "a" | "b", amount: number, at: number): MallBeat {
  const display = (amount / Number(proof.nav)).toFixed(4);
  return {
    actor, kind: "buy", key: String(at), at,
    fill: { symbol: "TSLAc", display },
    note: { tone: "spent", amount: String(amount * 1_000_000) },
    label: `Scout ${actor.toUpperCase()} spends ${amount} test USDC. At the recorded NAV, that models ${display} TSLAc.`,
  };
}

const plan = { tone: "plan", amount: null } as const;
const refused = { tone: "refused", amount: null } as const;
export const steps: readonly { title: string; receipt?: number; beat: MallBeat }[] = [
  { title: "Set the limit", receipt: 0, beat: { key: "1", at: 1, actor: "a", kind: "arrive", note: plan,
    label: "The owner gives Scout A a weekly allowance of 20 test USDC for TSLAc." } },
  { title: "Scout A spends 12", receipt: 1, beat: buy("a", 12, 2) },
  { title: "Switch to Scout B", receipt: 2, beat: { key: "3", at: 3, kind: "handover", from: "a", to: "b", note: plan,
    label: "The owner changes the signer. Scout B inherits the 8 left this week." } },
  { title: "10 is too much", beat: { key: "4", at: 4, actor: "b", kind: "refused", note: refused,
    label: "Scout B requests 10. Only 8 remains, so the bank refuses the entire request." } },
  { title: "Stale price", beat: { key: "5", at: 5, actor: "b", kind: "skipped", note: { tone: "held", amount: null },
    label: "Even a request for 8 must wait if the TSLAc price is stale. No debit." } },
  { title: "Scout B spends 8", receipt: 3, beat: buy("b", 8, 6) },
  { title: "Old key refused", beat: { key: "7", at: 7, actor: "a", kind: "refused", note: refused,
    label: "Scout A lost authority at handover. Together the agents spent exactly 20 test USDC." } },
];

export function checkRequest(amount: number, stale: boolean, oldKey: boolean) {
  if (oldKey) return "Refused · Scout A no longer controls this plan.";
  if (amount > 8) return "Refused · only 8 available. No debit.";
  if (stale) return "Skipped · the price is stale. No debit.";
  return `Within the cap · ${8 - amount} test USDC would remain.`;
}
