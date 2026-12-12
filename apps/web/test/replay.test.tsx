import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Replay } from "../src/replay/Replay";
import { steps } from "../src/replay/story";
import proof from "../src/replay/plan.json";
import { storyWeek, storyHolder } from "../src/lib/mallLedger";
afterEach(() => vi.unstubAllGlobals());

it("keeps the replay synchronized with each receipt and never counts a refusal as a debit", () => {
  const beats = steps.map(s => s.beat);
  expect(steps.flatMap(s => s.receipt ?? [])).toEqual([0,1,2,3]);
  steps.forEach(({receipt}, i) => {
    const history = beats.slice(0, i + 1);
    expect(storyHolder(history)).toBe(i < 2 ? "a" : "b");
    const left = Number(storyWeek(history, "20000000").left) / 1e6;
    expect(left).toBe([20,8,8,8,8,0,0][i]);
    if (receipt !== undefined) expect(left).toBe(proof.receipts[receipt]?.left);
    else expect(beats[i]?.note.amount).toBeNull();
  });
});

it("offers a wallet-free policy experiment even without motion or WebGL", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<Replay/>);
  expect(screen.getAllByRole("link", {name: /BaseScan/})).toHaveLength(4);
  expect(screen.getByRole("button", {name: "Play"})).toBeTruthy();
  expect(screen.getByText(/Refused · only 8/)).toBeTruthy();
  fireEvent.change(screen.getByRole("slider"), {target: {value: "8"}});
  expect(screen.getByText(/Within the cap · 0/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Stale price"));
  expect(screen.getByText(/Skipped · the price/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Use Scout A/));
  expect(screen.getByText(/Refused · Scout A/)).toBeTruthy();
});
