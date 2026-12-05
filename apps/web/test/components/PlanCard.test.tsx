import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanCard } from "../../src/components/PlanCard";
import { PendingActions } from "../../src/components/PendingActions";
import { makePlan, NOW, SIGNER, TX } from "../fixtures";

const EXPLORER = "https://sepolia.basescan.org";

describe("PlanCard", () => {
  it("shows the remaining-of-cap meter in test USDC", () => {
    render(<PlanCard plan={makePlan()} now={NOW} explorerUrl={EXPLORER} />);
    expect(screen.getByText("8.00 of 20.00 left")).toBeTruthy();
    expect(screen.getByText("test USDC")).toBeTruthy();
    const meter = screen.getByRole("meter", { name: "Remaining weekly allowance" });
    expect(meter.getAttribute("aria-valuenow")).toBe("40");
    expect(meter.getAttribute("aria-valuetext")).toBe("8.00 of 20.00 test USDC left");
  });

  it("shows the reset, the no-carry-over rule, the agent and the version", () => {
    render(<PlanCard plan={makePlan({ version: 2 })} now={NOW} explorerUrl={EXPLORER} />);
    expect(screen.getByText(/^Resets /)).toBeTruthy();
    expect(screen.getByText("(in 6 days)")).toBeTruthy();
    expect(screen.getByText("Unspent allowance does not carry over.")).toBeTruthy();
    expect(screen.getByText("@atlas")).toBeTruthy();
    expect(screen.getByText("v2")).toBeTruthy();
    expect(screen.getByText("50.00 test USDC")).toBeTruthy();
    expect(screen.getByText("Block 123456 · read now")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("shows the revoked state instead of the meter", () => {
    render(<PlanCard plan={makePlan({ revoked: true })} now={NOW} explorerUrl={EXPLORER} />);
    expect(screen.getByText("Revoked")).toBeTruthy();
    expect(screen.getByText(/This plan is revoked/)).toBeTruthy();
    expect(screen.queryByRole("meter")).toBeNull();
  });
});

describe("PendingActions", () => {
  it("lists owner actions with status and transaction link", () => {
    render(
      <PendingActions
        now={NOW}
        explorerUrl={EXPLORER}
        actions={[{ id: "act_1", kind: "handover", status: "submitted", newSigner: SIGNER, txHash: TX, createdAt: NOW - 120 }]}
      />,
    );
    expect(screen.getByText("Hand over to another agent")).toBeTruthy();
    expect(screen.getByText("Submitted · confirming")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View transaction/ }).getAttribute("href")).toBe(`${EXPLORER}/tx/${TX}`);
  });
});
