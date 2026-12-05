import type { PendingAction, PreparedAction } from "@agent-bank/sdk";
import { describe, expect, it, vi } from "vitest";
import { runPreparedAction } from "../../src/lib/actions";
import { WalletError } from "../../src/lib/wallet";
import { EOA, OWNER, TX } from "../fixtures";

const action: PendingAction = { id: "act_1", kind: "handover", status: "prepared", newSigner: OWNER, txHash: null, createdAt: 1 };
const prepared: PreparedAction = {
  action,
  call: { chainId: 84532, from: EOA, to: OWNER, data: "0xabcd", value: "0", description: "Hand over" },
  expiresAt: 100,
};

function deps(send: () => Promise<`0x${string}`>, cancel: () => Promise<PendingAction> = async () => ({ ...action, status: "cancelled" })) {
  return {
    api: {
      markSubmitted: vi.fn(async (id: string, txHash: string): Promise<PendingAction> => ({ ...action, id, status: "submitted", txHash })),
      cancelAction: vi.fn(cancel),
    },
    wallet: { sendCall: vi.fn(send) },
  };
}

describe("runPreparedAction", () => {
  it("sends the call and marks the action submitted with the tx hash", async () => {
    const d = deps(async () => TX as `0x${string}`);
    const result = await runPreparedAction(d, prepared);
    expect(d.wallet.sendCall).toHaveBeenCalledWith(prepared.call);
    expect(d.api.markSubmitted).toHaveBeenCalledWith("act_1", TX);
    expect(result).toEqual({ txHash: TX, action: { ...action, status: "submitted", txHash: TX } });
  });

  it("cancels the bank action when the owner rejects in the wallet", async () => {
    const rejection = new WalletError("rejected", "You rejected the transaction in your wallet.");
    const d = deps(async () => {
      throw rejection;
    });
    await expect(runPreparedAction(d, prepared)).rejects.toBe(rejection);
    expect(d.api.cancelAction).toHaveBeenCalledWith("act_1");
    expect(d.api.markSubmitted).not.toHaveBeenCalled();
  });

  it("explains when the cancel itself fails", async () => {
    const d = deps(
      async () => {
        throw new WalletError("rejected", "You rejected the transaction in your wallet.");
      },
      async () => {
        throw new Error("bank down");
      },
    );
    await expect(runPreparedAction(d, prepared)).rejects.toThrow(/still lists the handover as prepared/);
  });

  it("does not cancel on other wallet failures", async () => {
    const d = deps(async () => {
      throw new WalletError("wrong_account", "Switch accounts.");
    });
    await expect(runPreparedAction(d, prepared)).rejects.toThrow("Switch accounts.");
    expect(d.api.cancelAction).not.toHaveBeenCalled();
  });
});
