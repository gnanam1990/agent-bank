import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MandateHistory } from "../../src/components/MandateHistory";
import { ReceiptsList } from "../../src/components/ReceiptsList";
import { makeReceipt, OWNER, SIGNER, TX } from "../fixtures";

describe("ReceiptsList", () => {
  it("labels paper fills as simulated stock purchases, never as held stock", () => {
    render(<ReceiptsList receipts={[makeReceipt()]} />);
    expect(screen.getByText("Simulated stock purchase")).toBeTruthy();
    expect(screen.getByText("paper only, not held")).toBeTruthy();
    expect(screen.getByText("5.00 test USDC")).toBeTruthy();
    expect(screen.getByText("Confirmed")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Block 123450/ }).getAttribute("href")).toBe(`https://sepolia.basescan.org/tx/${TX}`);
  });

  it("shows confirming receipts and plain payments", () => {
    render(<ReceiptsList receipts={[makeReceipt({ confirmed: false, paperFill: null })]} />);
    expect(screen.getByText("Confirming")).toBeTruthy();
    expect(screen.getByText(/Paid to/)).toBeTruthy();
  });

  it("shows an empty state", () => {
    render(<ReceiptsList receipts={[]} />);
    expect(screen.getByText(/No spending yet/)).toBeTruthy();
  });
});

describe("MandateHistory", () => {
  it("lists created, replaced and revoked events with explorer links", () => {
    const base = { planId: "1", txHash: TX, confirmed: true, superseded: false, explorerUrl: `https://sepolia.basescan.org/tx/${TX}` } as const;
    render(
      <MandateHistory
        events={[
          { ...base, kind: "created", oldSigner: null, newSigner: SIGNER, version: 1, blockNumber: "10" },
          { ...base, kind: "replaced", oldSigner: SIGNER, newSigner: OWNER, version: 2, blockNumber: "20" },
          { ...base, kind: "revoked", oldSigner: OWNER, newSigner: null, version: 2, blockNumber: "30", confirmed: false },
        ]}
      />,
    );
    const labels = screen.getAllByRole("listitem").map((li) => li.querySelector("strong")?.textContent);
    expect(labels).toEqual(["Plan revoked", "Agent handed over", "Plan created"]);
    expect(screen.getByText("Confirming")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
  });
});
