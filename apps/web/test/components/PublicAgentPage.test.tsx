import type { PublicAgentProfile } from "@agent-bank/sdk";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PublicAgentPage } from "../../src/components/PublicAgentPage";
import { ApiError } from "../../src/lib/api";

const profile: PublicAgentProfile = {
  handle: "atlas",
  displayName: "Atlas Buyer",
  photoUrl: null,
  trustLevel: "New",
  loanHistory: "No loan history",
  createdAt: Date.UTC(2026, 10, 20, 12) / 1000,
};

describe("PublicAgentPage", () => {
  it("shows the agent's public profile", async () => {
    const api = { publicAgent: vi.fn(async () => profile) };
    render(<PublicAgentPage api={api} handle="atlas" />);
    expect(await screen.findByRole("heading", { name: "Atlas Buyer" })).toBeTruthy();
    expect(api.publicAgent).toHaveBeenCalledWith("atlas");
    expect(screen.getByText("@atlas")).toBeTruthy();
    expect(screen.getByText("Trust level: New")).toBeTruthy();
    expect(screen.getByText("No loan history")).toBeTruthy();
    expect(screen.getByText("November 20, 2026")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Atlas Buyer (no photo)" }).textContent).toBe("AB");
  });

  it("uses an https photo when there is one", async () => {
    const api = { publicAgent: vi.fn(async () => ({ ...profile, photoUrl: "https://example.com/atlas.png" })) };
    render(<PublicAgentPage api={api} handle="atlas" />);
    const img = await screen.findByRole("img", { name: "Photo of Atlas Buyer" });
    expect(img.getAttribute("src")).toBe("https://example.com/atlas.png");
  });

  it("shows the bank's error when the agent does not exist", async () => {
    const api = {
      publicAgent: vi.fn(async (): Promise<PublicAgentProfile> => {
        throw new ApiError(404, "agent_not_found", "No agent has that handle.");
      }),
    };
    render(<PublicAgentPage api={api} handle="ghost" />);
    expect((await screen.findByRole("alert")).textContent).toBe("No agent has that handle. (agent_not_found)");
  });
});
