import type { PendingAction, PreparedAction } from "@agent-bank/sdk";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Dashboard } from "../../src/components/Dashboard";
import type { OwnerOps } from "../../src/components/ownerOps";
import { PlanControls } from "../../src/components/PlanControls";
import { SignIn } from "../../src/components/SignIn";
import { StatusProvider } from "../../src/components/StatusRegion";
import type { BankApi } from "../../src/lib/api";
import type { Agent } from "../../src/lib/schemas";
import type { InjectedWallet } from "../../src/lib/wallet";
import { WalletError } from "../../src/lib/wallet";
import { EOA, makePlan, makeStatement, NOW, OWNER, SIGNER, TX } from "../fixtures";

const HASH = TX as `0x${string}`;
const agents: Agent[] = [
  { id: "agt_1", handle: "atlas", displayName: "Atlas", signer: SIGNER, photoUrl: null, createdAt: NOW },
  { id: "agt_2", handle: "nova", displayName: "Nova", signer: OWNER, photoUrl: null, createdAt: NOW },
];
const call = { chainId: 84532, from: EOA, to: OWNER, data: "0xabcd", value: "0" as const, description: "x" };
const action = (kind: PendingAction["kind"]): PendingAction => ({ id: `act_${kind}`, kind, status: "prepared", newSigner: null, txHash: null, createdAt: NOW });
const prepared = (kind: PendingAction["kind"]): PreparedAction => ({ action: action(kind), call, expiresAt: NOW + 600 });

function fakeWallet(overrides: Partial<InjectedWallet> = {}): InjectedWallet {
  return {
    connect: vi.fn(async () => EOA as `0x${string}`),
    signMessage: vi.fn(async () => `0x${"11".repeat(65)}` as `0x${string}`),
    sendCall: vi.fn(async () => HASH),
    waitForReceipt: vi.fn(async () => "success" as const),
    ...overrides,
  };
}

function fakeApi(overrides: Partial<BankApi> = {}): BankApi {
  const unused = async (): Promise<never> => {
    throw new Error("not used in this test");
  };
  return {
    authChallenge: vi.fn(async () => ({ nonce: "ab".repeat(16), message: "Agent Bank owner sign-in", expiresAt: NOW + 300 })),
    authVerify: vi.fn(async () => ({ token: "abs_t", owner: OWNER, expiresAt: NOW + 3600 })),
    me: unused,
    prepareWallet: vi.fn(async () => ({ wallet: OWNER, deployed: false, call })),
    registerAgent: unused,
    listAgents: vi.fn(async () => agents),
    listPlans: unused,
    preparePlan: unused,
    getPlan: unused,
    planReceipts: unused,
    prepareHandover: vi.fn(async () => prepared("handover")),
    prepareRevoke: vi.fn(async () => prepared("revoke")),
    markSubmitted: vi.fn(async (id: string) => ({ ...action("handover"), id, status: "submitted" as const, txHash: TX })),
    cancelAction: vi.fn(async (id: string) => ({ ...action("handover"), id, status: "cancelled" as const })),
    statement: vi.fn(async () => makeStatement()),
    listWebhooks: vi.fn(async () => []),
    createWebhook: unused,
    rotateWebhook: unused,
    listEvents: vi.fn(async () => []),
    publicAgent: unused,
    ...overrides,
  };
}

describe("SignIn flow", () => {
  it("connects, creates a smart wallet, signs the challenge and returns the session", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const wallet = fakeWallet();
    const onSignedIn = vi.fn();
    render(
      <StatusProvider>
        <SignIn api={api} getWallet={() => wallet} explorerUrl="https://sepolia.basescan.org" onSignedIn={onSignedIn} />
      </StatusProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(await screen.findByText("Connected")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create smart wallet" }));
    expect(await screen.findByText("Smart wallet created.")).toBeTruthy();
    expect(api.prepareWallet).toHaveBeenCalledWith(EOA);
    expect(wallet.sendCall).toHaveBeenCalledWith(call);
    expect((screen.getByLabelText("Smart wallet address") as HTMLInputElement).value).toBe(OWNER);
    expect(screen.getByRole("link", { name: "faucet.circle.com" }).getAttribute("href")).toBe("https://faucet.circle.com");

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ token: "abs_t", owner: OWNER, eoa: EOA, expiresAt: NOW + 3600 }));
    expect(api.authChallenge).toHaveBeenCalledWith(OWNER, EOA);
    expect(wallet.signMessage).toHaveBeenCalledWith(EOA, "Agent Bank owner sign-in");
  });

  it("validates the smart wallet address and announces wallet errors", async () => {
    const user = userEvent.setup();
    const wallet = fakeWallet({
      signMessage: vi.fn(async () => {
        throw new WalletError("rejected", "You rejected the sign-in signature in your wallet.");
      }),
    });
    const onSignedIn = vi.fn();
    render(
      <StatusProvider>
        <SignIn api={fakeApi()} getWallet={() => wallet} explorerUrl="https://sepolia.basescan.org" onSignedIn={onSignedIn} />
      </StatusProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Connect wallet" }));
    await screen.findByText("Connected");
    await user.type(screen.getByLabelText("Smart wallet address"), "0x123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert").textContent).toMatch(/0x followed by 40 hex/);

    await user.clear(screen.getByLabelText("Smart wallet address"));
    await user.type(screen.getByLabelText("Smart wallet address"), OWNER);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("You rejected the sign-in signature in your wallet.")).toBeTruthy();
    expect(onSignedIn).not.toHaveBeenCalled();
  });
});

describe("PlanControls", () => {
  function setup(api: BankApi, wallet: InjectedWallet) {
    const ops: OwnerOps = {
      api,
      session: { token: "t", owner: OWNER, eoa: EOA, expiresAt: NOW + 60 },
      explorerUrl: "https://sepolia.basescan.org",
      getWallet: () => wallet,
      refresh: vi.fn(),
      expectChange: vi.fn(),
    };
    render(
      <StatusProvider>
        <PlanControls plan={makePlan()} agents={agents} ops={ops} now={NOW} />
      </StatusProvider>,
    );
    return ops;
  }

  it("hands the plan over to another agent and marks the action submitted", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const wallet = fakeWallet();
    const ops = setup(api, wallet);
    const select = screen.getByLabelText("Hand over to another agent");
    expect(within(select).queryByRole("option", { name: /@atlas/ })).toBeNull();
    await user.selectOptions(select, "nova");
    await user.click(screen.getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(ops.expectChange).toHaveBeenCalled());
    expect(api.prepareHandover).toHaveBeenCalledWith("1", "nova");
    expect(api.markSubmitted).toHaveBeenCalledWith("act_handover", TX);
    expect(await screen.findByText(/Handover to @nova submitted/)).toBeTruthy();
  });

  it("asks for confirmation before revoking, and cancels when the wallet rejects", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const wallet = fakeWallet({
      sendCall: vi.fn(async () => {
        throw new WalletError("rejected", "You rejected the transaction in your wallet.");
      }),
    });
    const ops = setup(api, wallet);
    await user.click(screen.getByRole("button", { name: "Revoke plan" }));
    await user.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect(await screen.findByText("You rejected the transaction in your wallet.")).toBeTruthy();
    expect(api.prepareRevoke).toHaveBeenCalledWith("1");
    expect(api.cancelAction).toHaveBeenCalledWith("act_revoke");
    expect(ops.refresh).toHaveBeenCalled();
    expect(ops.expectChange).not.toHaveBeenCalled();
  });
});

describe("Dashboard", () => {
  it("loads the statement and agents and renders every panel", async () => {
    const api = fakeApi();
    render(
      <StatusProvider>
        <Dashboard api={api} session={{ token: "t", owner: OWNER, eoa: EOA, expiresAt: NOW + 60 }} explorerUrl="https://sepolia.basescan.org" getWallet={() => fakeWallet()} />
      </StatusProvider>,
    );
    expect(await screen.findByText("8.00 of 20.00 left")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Activity" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Receipts" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Mandate history" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Webhooks" })).toBeTruthy();
    expect(await screen.findAllByRole("link", { name: "Public page" })).toHaveLength(2);
    expect(screen.getByText(/refreshing every 15 s/)).toBeTruthy();
  });

  it("shows the error banner when the statement fails", async () => {
    const api = fakeApi({
      statement: vi.fn(async () => {
        throw new Error("Could not reach the bank.");
      }),
    });
    render(
      <StatusProvider>
        <Dashboard api={api} session={{ token: "t", owner: OWNER, eoa: EOA, expiresAt: NOW + 60 }} explorerUrl="https://sepolia.basescan.org" getWallet={() => fakeWallet()} />
      </StatusProvider>,
    );
    expect((await screen.findByText("Could not reach the bank.")).getAttribute("role")).toBe("alert");
  });
});
