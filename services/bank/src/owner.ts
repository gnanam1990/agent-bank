import { randomBytes, randomUUID } from "node:crypto";
import { PERIOD_SECONDS, type PendingAction, type PreparedAction, type PreparedCall, type PublicAgentProfile } from "@agent-bank/sdk";
import { getAddress, isAddress, isHash, type Address, type Hex } from "viem";
import type { Auth } from "./auth.js";
import {
  addOwnerCall,
  approvePermissionCall,
  createPlanCall,
  encodeCreateAccount,
  encodeWalletBatch,
  replaceAgentCall,
  revokePlanCall,
  type SpendPermission,
  type WalletCall,
} from "./chain/abi.js";
import type { PlansChain } from "./chain/ports.js";
import { isUniqueViolation, type AgentRow, type OwnerActionRow, type Store } from "./db/store.js";
import { HttpError } from "./errors.js";
import { pendingActionView } from "./views.js";

export interface OwnerDeps {
  readonly store: Store;
  readonly chain: PlansChain;
  readonly auth: Auth;
  readonly manager: Address;
  readonly factory: Address;
  /** The test token the plan spends (Base Sepolia USDC). */
  readonly token: Address;
  /** The stock the plan names (TSLAc on Base Mainnet). */
  readonly stock: Address;
  readonly demoPayee: Address | undefined;
  readonly nowSec: () => number;
  readonly actionTtlSec?: number;
}

export interface PlanInput {
  readonly from: string;
  readonly agentHandle: string;
  /** Weekly cap in token base units. */
  readonly weeklyCap: bigint;
  readonly payee?: string;
  readonly startsAt?: number;
  readonly durationDays?: number;
}

const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const DAY_SEC = 86_400;
const DEFAULT_DURATION_DAYS = 28;
const MAX_DURATION_DAYS = 365;
const DEFAULT_ACTION_TTL_SEC = 30 * 60;

function address(value: string, field: string): Address {
  if (!isAddress(value, { strict: false })) throw new HttpError(400, "invalid_address", `${field} must be an address`);
  return getAddress(value);
}

/**
 * Prepares the owner's chain actions as calldata for their own key to send: the bank never holds owner keys.
 * Plan creation, agent handover and revocation all run as a batch on the owner's smart wallet.
 */
export class OwnerService {
  constructor(private readonly deps: OwnerDeps) {}

  registerAgent(
    owner: Address,
    input: { handle: string; displayName: string; signer: string; photoUrl?: string | null | undefined },
  ): { agent: AgentRow; apiKey: { id: string; token: string } } {
    const handle = input.handle.trim().toLowerCase();
    if (!HANDLE.test(handle)) throw new HttpError(400, "invalid_handle", "handle must be 3-32 characters: a-z, 0-9 and inner hyphens");
    const displayName = input.displayName.trim();
    if (displayName.length < 1 || displayName.length > 64) throw new HttpError(400, "invalid_display_name", "display name must be 1-64 characters");
    const photoUrl = input.photoUrl ?? null;
    if (photoUrl !== null && !/^https:\/\/\S{1,500}$/.test(photoUrl)) throw new HttpError(400, "invalid_photo_url", "photo URL must be https");
    const agent: AgentRow = {
      id: `agt_${randomUUID()}`,
      owner,
      handle,
      display_name: displayName,
      photo_url: photoUrl,
      signer: address(input.signer, "signer"),
      created_at: this.deps.nowSec(),
    };
    const { store, auth } = this.deps;
    try {
      return store.transaction(() => {
        store.insertAgent(agent);
        return { agent, apiKey: auth.issueApiKey({ kind: "agent", owner, agentId: agent.id, label: `agent ${handle}` }) };
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, "handle_taken", "That handle is already registered.");
      throw err;
    }
  }

  publicProfile(handle: string): PublicAgentProfile {
    const agent = this.deps.store.findAgentByHandle(handle.toLowerCase());
    if (!agent) throw new HttpError(404, "agent_not_found", "No agent has that handle.");
    return {
      handle: agent.handle,
      displayName: agent.display_name,
      photoUrl: agent.photo_url,
      trustLevel: "New",
      loanHistory: "No loan history",
      createdAt: agent.created_at,
    };
  }

  /** Calldata for the owner's EOA to deploy a Coinbase Smart Wallet owned by it and the SpendPermissionManager. */
  async prepareWallet(fromInput: string, nonce = 0n): Promise<{ wallet: Address; deployed: boolean; call: PreparedCall }> {
    const { chain, factory, manager } = this.deps;
    const from = address(fromInput, "from");
    const wallet = await chain.predictWallet(from, nonce);
    const deployed = await chain.hasCode(wallet);
    return {
      wallet,
      deployed,
      call: this.call(from, factory, encodeCreateAccount(from, manager, nonce), `Create smart wallet ${wallet} (owners: your key and the SpendPermissionManager)`),
    };
  }

  async preparePlan(owner: Address, input: PlanInput): Promise<{ call: PreparedCall; permission: Record<string, string | number> }> {
    const { chain, manager, token, stock } = this.deps;
    const from = await this.requireWalletOwner(owner, input.from);
    const agent = this.ownedAgent(owner, input.agentHandle);
    if (input.weeklyCap <= 0n || input.weeklyCap >= 2n ** 160n) throw new HttpError(400, "invalid_cap", "weekly cap must be a positive uint160");
    const payee = input.payee ? address(input.payee, "payee") : this.deps.demoPayee;
    if (!payee) throw new HttpError(400, "payee_required", "payee is required (no demo payee is configured)");
    const days = input.durationDays ?? DEFAULT_DURATION_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > MAX_DURATION_DAYS) throw new HttpError(400, "invalid_duration", `duration must be 1-${MAX_DURATION_DAYS} days`);
    const start = input.startsAt ?? this.deps.nowSec();
    const permission: SpendPermission = {
      account: owner,
      spender: chain.plansAddress,
      token,
      allowance: input.weeklyCap,
      period: PERIOD_SECONDS,
      start,
      end: start + days * DAY_SEC,
      salt: BigInt(`0x${randomBytes(16).toString("hex")}`),
      extraData: "0x",
    };
    const calls: WalletCall[] = [];
    if (!(await chain.isManagerOwner(owner))) calls.push(addOwnerCall(owner, manager));
    calls.push(approvePermissionCall(manager, permission), createPlanCall(chain.plansAddress, permission, getAddress(agent.signer), payee, stock));
    return {
      call: this.call(from, owner, encodeWalletBatch(calls), `Create a Stock Allowance plan for ${agent.handle}: weekly cap ${input.weeklyCap} base units`),
      permission: { ...permission, allowance: permission.allowance.toString(), salt: permission.salt.toString() },
    };
  }

  async prepareHandover(owner: Address, planId: bigint, input: { from: string; agentHandle: string }): Promise<PreparedAction> {
    const from = await this.requireWalletOwner(owner, input.from);
    const plan = await this.ownedLivePlan(owner, planId);
    const agent = this.ownedAgent(owner, input.agentHandle);
    const newSigner = getAddress(agent.signer);
    if (newSigner === getAddress(plan.signer)) throw new HttpError(409, "already_current_agent", "That agent already holds this plan.");
    const row = this.newAction(owner, planId, "handover", newSigner, plan.version);
    const data = encodeWalletBatch([replaceAgentCall(this.deps.chain.plansAddress, planId, newSigner, plan.version)]);
    return this.prepared(row, this.call(from, owner, data, `Hand plan ${planId} to ${agent.handle}; version ${plan.version} → ${plan.version + 1}`));
  }

  async prepareRevoke(owner: Address, planId: bigint, input: { from: string }): Promise<PreparedAction> {
    const from = await this.requireWalletOwner(owner, input.from);
    const plan = await this.ownedLivePlan(owner, planId);
    const row = this.newAction(owner, planId, "revoke", null, plan.version);
    const data = encodeWalletBatch([revokePlanCall(this.deps.chain.plansAddress, planId)]);
    return this.prepared(row, this.call(from, owner, data, `Revoke plan ${planId}: no agent can spend from it again`));
  }

  markSubmitted(owner: Address, actionId: string, txHash: string): PendingAction {
    if (!isHash(txHash)) throw new HttpError(400, "invalid_tx_hash", "txHash must be a 32-byte hex hash");
    const action = this.openAction(owner, actionId);
    this.deps.store.updateOwnerAction(action.id, { status: "submitted", tx_hash: txHash, updated_at: this.deps.nowSec() });
    return this.actionView(action.id);
  }

  cancel(owner: Address, actionId: string): PendingAction {
    const action = this.openAction(owner, actionId);
    this.deps.store.updateOwnerAction(action.id, { status: "cancelled", updated_at: this.deps.nowSec() });
    return this.actionView(action.id);
  }

  private actionView(id: string): PendingAction {
    const row = this.deps.store.findOwnerAction(id);
    if (!row) throw new HttpError(404, "action_not_found", "No such action.");
    return pendingActionView(row);
  }

  private openAction(owner: Address, actionId: string): OwnerActionRow {
    const action = this.deps.store.findOwnerAction(actionId);
    if (!action || getAddress(action.owner) !== owner) throw new HttpError(404, "action_not_found", "No such action.");
    if (action.status !== "prepared" && action.status !== "submitted") throw new HttpError(409, "action_closed", `The action is already ${action.status}.`);
    return action;
  }

  private newAction(owner: Address, planId: bigint, kind: "handover" | "revoke", newSigner: Address | null, version: number): OwnerActionRow {
    const now = this.deps.nowSec();
    const row: OwnerActionRow = {
      id: `act_${randomUUID()}`,
      owner,
      plan_id: planId.toString(),
      kind,
      new_signer: newSigner,
      expected_version: version,
      status: "prepared",
      tx_hash: null,
      created_at: now,
      expires_at: now + (this.deps.actionTtlSec ?? DEFAULT_ACTION_TTL_SEC),
      updated_at: now,
    };
    this.deps.store.insertOwnerAction(row);
    return row;
  }

  private prepared(row: OwnerActionRow, call: PreparedCall): PreparedAction {
    return { action: pendingActionView(row), call, expiresAt: row.expires_at };
  }

  private call(from: Address, to: Address, data: Hex, description: string): PreparedCall {
    return { chainId: this.deps.chain.chainId, from, to, data, value: "0", description };
  }

  private async requireWalletOwner(owner: Address, fromInput: string): Promise<Address> {
    const from = address(fromInput, "from");
    if (!(await this.deps.chain.isWalletOwner(owner, from))) throw new HttpError(403, "not_wallet_owner", "That key is not an owner of the signed-in smart wallet.");
    return from;
  }

  private ownedAgent(owner: Address, handle: string): AgentRow {
    const agent = this.deps.store.findAgentByHandle(handle.toLowerCase());
    if (!agent || getAddress(agent.owner) !== owner) throw new HttpError(404, "agent_not_found", "You have no agent with that handle.");
    return agent;
  }

  private async ownedLivePlan(owner: Address, planId: bigint): Promise<{ signer: Address; version: number }> {
    const snap = await this.deps.chain.readPlan(planId);
    if (!snap || getAddress(snap.plan.owner) !== owner) throw new HttpError(404, "plan_not_found", "No plan with this ID exists for this owner.");
    if (snap.plan.revoked) throw new HttpError(409, "plan_revoked", "The plan is already revoked.");
    return { signer: snap.plan.signer, version: snap.plan.version };
  }
}
