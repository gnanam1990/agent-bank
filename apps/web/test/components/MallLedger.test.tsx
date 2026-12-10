import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { MallLedger } from "../../src/components/MallLedger";
import type { ScoutCard } from "../../src/lib/mallLedger";
import { DEMO_BEATS, type MallBeat } from "../../src/lib/mallScript";
import type { MallPick } from "../../src/mall/types";

const SCOUTS: Partial<Record<"a" | "b", ScoutCard>> = {
  a: { name: "@atlas", isAgent: false },
  b: { name: "@bolt", isAgent: true, week: { cap: "20000000", spent: "12000000", left: "8000000" } },
};

function Harness({ beats, storyCap, start = null }: { beats: readonly MallBeat[]; storyCap?: string; start?: MallPick | null }) {
  const [pick, setPick] = useState<MallPick | null>(start);
  return <MallLedger beats={beats} scouts={SCOUTS} cast={["a", "b"]} clock="step" storyCap={storyCap} pick={pick} onPick={setPick} />;
}

describe("MallLedger", () => {
  it("lists the trades newest first, money out in minus and stock in in plus", () => {
    render(<Harness beats={DEMO_BEATS.slice(0, 4)} />);
    const rows = within(screen.getByRole("list", { name: "Trades" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Refused"),
      expect.stringContaining("Handed over"),
      expect.stringMatching(/Bought TSLAc.*−12\.00 USDC.*\+0\.0295 TSLAc/),
      expect.stringContaining("Plan created"),
    ]);
  });

  it("says so when nothing has happened yet", () => {
    render(<Harness beats={[]} />);
    expect(screen.getByText("No trades yet.")).toBeTruthy();
  });

  it("opens a Scout's card from the keyboard: the plan's week and its last move", async () => {
    const user = userEvent.setup();
    render(<Harness beats={DEMO_BEATS.slice(0, 4)} />);
    await user.click(screen.getByRole("button", { name: "@bolt" }));
    const card = screen.getByRole("region", { name: "@bolt" });
    expect(card.textContent).toContain("The plan's agent");
    expect(card.textContent).toContain("Weekly cap20.00 USDC");
    expect(card.textContent).toContain("Spent this week12.00 USDC");
    expect(card.textContent).toContain("Left8.00 USDC");
    expect(card.textContent).toMatch(/Last move.*was refused/);
    expect(screen.getByRole("status").textContent).toBe("Inspecting @bolt");
    await user.click(within(card).getByRole("button", { name: "Close @bolt" }));
    expect(screen.queryByRole("region", { name: "@bolt" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "@bolt" }));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("lets the keyboard reach and scroll the list of trades", () => {
    render(<Harness beats={DEMO_BEATS.slice(0, 4)} />);
    expect(screen.getByRole("list", { name: "Trades" }).getAttribute("tabindex")).toBe("0");
  });

  it("works a demo story's week out from the beats so far", async () => {
    const user = userEvent.setup();
    render(<Harness beats={DEMO_BEATS.slice(0, 2)} storyCap="20000000" />);
    await user.click(screen.getByRole("button", { name: "@atlas" }));
    const card = screen.getByRole("region", { name: "@atlas" });
    expect(card.textContent).toContain("The plan's agent");
    expect(card.textContent).toContain("Left8.00 USDC");
  });

  it("shows a shop's buys and its last trade, also when opened from a click in the mall", () => {
    render(<Harness beats={DEMO_BEATS} start={{ kind: "shop", symbol: "TSLAc" }} />);
    const card = screen.getByRole("region", { name: "TSLAc shop" });
    expect(card.textContent).toContain("Buys2");
    expect(card.textContent).toContain("Spent here20.00 USDC");
    expect(card.textContent).toMatch(/Last trade.*0\.0197 TSLAc/);
    expect(screen.getByRole("button", { name: "TSLAc · 2 buys" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("tells a shop with no sales apart", () => {
    render(<Harness beats={DEMO_BEATS} start={{ kind: "shop", symbol: "NVDAc" }} />);
    expect(screen.getByRole("region", { name: "NVDAc shop" }).textContent).toContain("No buys here yet.");
  });
});
