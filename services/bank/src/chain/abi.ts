import { encodeAbiParameters, encodeFunctionData, type Address, type Hex } from "viem";
import { PLANS_ABI, SPEND_PERMISSION_MANAGER_ABI } from "./generated.js";

export { PLANS_ABI, SPEND_PERMISSION_MANAGER_ABI };

/** Coinbase Smart Wallet (v1.1) subset: owner-gated execution and owner management. */
export const SMART_WALLET_ABI = [
  {
    type: "function",
    name: "executeBatch",
    stateMutability: "payable",
    inputs: [
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "value", type: "uint256" },
          { name: "data", type: "bytes" },
        ],
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "execute",
    stateMutability: "payable",
    inputs: [
      { name: "target", type: "address" },
      { name: "value", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
    outputs: [],
  },
  { type: "function", name: "addOwnerAddress", stateMutability: "nonpayable", inputs: [{ name: "owner", type: "address" }], outputs: [] },
  { type: "function", name: "isOwnerAddress", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "bool" }] },
] as const;

export const SMART_WALLET_FACTORY_ABI = [
  {
    type: "function",
    name: "createAccount",
    stateMutability: "payable",
    inputs: [
      { name: "owners", type: "bytes[]" },
      { name: "nonce", type: "uint256" },
    ],
    outputs: [{ name: "account", type: "address" }],
  },
  {
    type: "function",
    name: "getAddress",
    stateMutability: "view",
    inputs: [
      { name: "owners", type: "bytes[]" },
      { name: "nonce", type: "uint256" },
    ],
    outputs: [{ type: "address" }],
  },
] as const;

export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

/** Mirrors ISpendPermissionManager.SpendPermission. */
export interface SpendPermission {
  readonly account: Address;
  readonly spender: Address;
  readonly token: Address;
  readonly allowance: bigint;
  readonly period: number;
  readonly start: number;
  readonly end: number;
  readonly salt: bigint;
  readonly extraData: Hex;
}

export interface WalletCall {
  readonly target: Address;
  readonly value: bigint;
  readonly data: Hex;
}

/** Owners for a new demo smart wallet: the owner's EOA, plus the manager so it can pull permitted funds. */
export function smartWalletOwners(eoa: Address, manager: Address): Hex[] {
  return [encodeAbiParameters([{ type: "address" }], [eoa]), encodeAbiParameters([{ type: "address" }], [manager])];
}

export function encodeCreateAccount(eoa: Address, manager: Address, nonce: bigint): Hex {
  return encodeFunctionData({ abi: SMART_WALLET_FACTORY_ABI, functionName: "createAccount", args: [smartWalletOwners(eoa, manager), nonce] });
}

/** Calldata for the owner's EOA to send to its smart wallet: run these calls as the wallet, atomically. */
export function encodeWalletBatch(calls: readonly WalletCall[]): Hex {
  return encodeFunctionData({ abi: SMART_WALLET_ABI, functionName: "executeBatch", args: [calls.map((c) => ({ ...c }))] });
}

export function addOwnerCall(wallet: Address, newOwner: Address): WalletCall {
  return { target: wallet, value: 0n, data: encodeFunctionData({ abi: SMART_WALLET_ABI, functionName: "addOwnerAddress", args: [newOwner] }) };
}

export function approvePermissionCall(manager: Address, permission: SpendPermission): WalletCall {
  return { target: manager, value: 0n, data: encodeFunctionData({ abi: SPEND_PERMISSION_MANAGER_ABI, functionName: "approve", args: [permission] }) };
}

export function createPlanCall(plans: Address, permission: SpendPermission, signer: Address, payee: Address, stock: Address): WalletCall {
  return {
    target: plans,
    value: 0n,
    data: encodeFunctionData({ abi: PLANS_ABI, functionName: "createPlan", args: [permission, signer, payee, stock] }),
  };
}

export function replaceAgentCall(plans: Address, planId: bigint, newSigner: Address, expectedVersion: number): WalletCall {
  return {
    target: plans,
    value: 0n,
    data: encodeFunctionData({ abi: PLANS_ABI, functionName: "replaceAgent", args: [planId, newSigner, expectedVersion] }),
  };
}

export function revokePlanCall(plans: Address, planId: bigint): WalletCall {
  return { target: plans, value: 0n, data: encodeFunctionData({ abi: PLANS_ABI, functionName: "revokePlan", args: [planId] }) };
}
