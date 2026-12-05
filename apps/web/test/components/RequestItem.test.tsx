import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityTimeline } from "../../src/components/ActivityTimeline";
import { RequestItem } from "../../src/components/RequestItem";
import { makeObservation, makeRequest, NOW, TX } from "../fixtures";

function renderItem(request: ReturnType<typeof makeRequest>) {
  return render(
    <ol>
      <RequestItem request={request} now={NOW} />
    </ol>,
  );
}

describe("RequestItem", () => {
  it("shows a refused request with the bank's message verbatim", () => {
    renderItem(
      makeRequest({
        status: "refused",
        blockedBy: "policy",
        reason: "cap_exceeded",
        message: "10.00 requested · 8.00 available",
        requested: "10000000",
        available: "8000000",
      }),
    );
    expect(screen.getByText("Refused")).toBeTruthy();
    expect(screen.getByText("10.00 requested · 8.00 available")).toBeTruthy();
    expect(screen.getByText("Plan policy")).toBeTruthy();
    expect(screen.getByText("10.00 test USDC")).toBeTruthy();
  });

  it("shows a skipped request's fixture label and the rehearsal override tag", () => {
    renderItem(
      makeRequest({
        status: "skipped",
        blockedBy: "market_data",
        reason: "stale_source",
        message: "Reference data is stale; nothing was debited.",
        observation: makeObservation(),
      }),
    );
    expect(screen.getByText("Skipped")).toBeTruthy();
    expect(screen.getByText("stale-weekend-close")).toBeTruthy();
    expect(screen.getByText("Rehearsal: market-session override")).toBeTruthy();
    expect(screen.getByText("Fixture (not live market data)")).toBeTruthy();
    expect(screen.getByText("2.0 h (max 15 min)")).toBeTruthy();
    expect(screen.getByText("$180.12 · round 42")).toBeTruthy();
    expect(screen.getByText("source is older than 15 minutes")).toBeTruthy();
    expect(screen.getByText("Market data")).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(true);
  });

  it("marks a settled spend that only ran under the rehearsal override, without opening the details", () => {
    renderItem(makeRequest({ observation: makeObservation({ source: "live", fixtureLabel: null, sessionOverride: true, decision: "proceed", reasons: [] }) }));
    expect(document.querySelector("details")?.open).toBe(false);
    expect(document.querySelector("summary")?.textContent).toContain("rehearsal override");
  });

  it("shows live data without the override tag", () => {
    renderItem(makeRequest({ observation: makeObservation({ source: "live", fixtureLabel: null, sessionOverride: false, decision: "proceed", reasons: [] }) }));
    expect(screen.getByText("Live feed")).toBeTruthy();
    expect(screen.queryByText("Rehearsal: market-session override")).toBeNull();
    expect(document.querySelector("details")?.open).toBe(false);
  });

  it("shows a confirmed execution with its explorer link and paper fill", () => {
    renderItem(
      makeRequest({
        status: "confirmed",
        execution: { txHash: TX, status: "confirmed", blockNumber: "99", explorerUrl: `https://sepolia.basescan.org/tx/${TX}`, revertReason: null },
        paperFill: { simulated: true, label: "Simulated stock purchase", symbol: "bNVDA", quantity: "1", decimals: 6, display: "0.055", priceDisplay: "$180.12", spend: "10000000" },
      }),
    );
    expect(screen.getByText("Confirmed")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Transaction on BaseScan/ }).getAttribute("href")).toBe(`https://sepolia.basescan.org/tx/${TX}`);
    expect(screen.getByText("Simulated stock purchase")).toBeTruthy();
    expect(screen.getByText("paper only, not held")).toBeTruthy();
  });
});

describe("ActivityTimeline", () => {
  it("orders requests newest first and shows an empty state", () => {
    const { unmount } = render(
      <ActivityTimeline now={NOW} requests={[makeRequest({ id: "old", amount: "1000000", createdAt: NOW - 500 }), makeRequest({ id: "new", amount: "2000000", createdAt: NOW - 5 })]} />,
    );
    const titles = screen.getAllByText(/test USDC$/).map((el) => el.textContent);
    expect(titles).toEqual(["2.00 test USDC", "1.00 test USDC"]);
    unmount();
    render(<ActivityTimeline now={NOW} requests={[]} />);
    expect(screen.getByText(/No requests yet/)).toBeTruthy();
  });
});
