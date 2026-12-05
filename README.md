# Agent Bank — Stock Allowance

One owner account for many agents. The first release proves one promise on Base Sepolia: **replacing an
agent preserves the owner's remaining weekly allowance.** Fund a 20-unit weekly plan, let agent A spend 12,
hand over to agent B, and B can spend at most the 8 that remain.

Built for Base Stocks Maxxing (Agentic Stock Finance track). Testnet only; simulated stock fills.

## Status

| Slice | State |
| --- | --- |
| 1 · Wallet and permission | Done on a Base Sepolia fork with the real SpendPermissionManager and a Coinbase Smart Wallet. Live signed run pending a funded deployer. |
| 2 · Plan and replacement | Contract done, tests B01–B08 pass. |
| 3 · Data and receipt integrity | Contract checks for stale, future, altered, fixture-signed and mismatched observations pass. Market-data reader and signer not started. |
| 4 · Interfaces and recovery | Not started. |
| 5 · Arc and CCTP | Not started. |

## Layout

- `contracts/` — Foundry project
  - `src/StockAllowancePlans.sol` — plans, agent handover, weekly cap, signed requests and observations
  - `src/BaseSepolia.sol` — verified Base Sepolia addresses
  - `test/StockAllowancePlans.t.sol` — acceptance tests B01–B08, D02/D03 (contract side)
  - `test/fork/` — the same flow against real Base Sepolia contracts

## Run

Foundry is installed at `%USERPROFILE%\.foundry\bin` (not on PATH by default).

```powershell
cd contracts
& "$env:USERPROFILE\.foundry\bin\forge.exe" test
```

Fork test against real Base Sepolia contracts (read-only, local fork, no keys needed):

```powershell
$env:BASE_SEPOLIA_RPC_URL = 'https://sepolia.base.org'; & "$env:USERPROFILE\.foundry\bin\forge.exe" test --match-path 'test/fork/*'
```

## How a debit is authorized

1. The owner's smart wallet approves a weekly `SpendPermission` whose spender is the plan contract, then
   calls `createPlan`. The SpendPermissionManager must be an owner of the wallet.
2. The current agent signs an EIP-712 `SpendRequest` bound to the plan, plan version, week index, stock,
   payee, amount, expiry and a unique request ID.
3. The observation service signs an EIP-712 `Observation` for that same request with the source feed,
   round, price and source timestamp. Stale, future-dated, expired or non-positive observations are refused.
4. Anyone may relay `execute`. The contract checks both signatures and the remaining weekly cap, records
   the consumption, pulls through the manager and forwards to the fixed payee in one transaction.

`replaceAgent` increments the plan version, so anything signed for the old agent stops working, while the
week's consumption stays. `revokePlan` also revokes the wallet permission.

## Trust model and limits (demo)

- **Observation signer is a gate, not a price oracle.** The contract checks its signature, request binding,
  freshness (source timestamp within `MAX_OBSERVATION_AGE`, not in the future), expiry and a positive price.
  Feed, source chain and decimals are signed for provenance but not checked on-chain, and the observation
  does not bind the amount. The signer can refuse debits but cannot move funds without the current agent's
  signature. It is immutable per deployment; rotate it by redeploying.
- **Agent signers** may be EOAs (including EIP-7702 delegated EOAs) or ERC-1271 contracts that validate the
  raw EIP-712 digest. A Coinbase Smart Wallet as the *agent* is not supported yet, because it expects a
  replay-safe wrapped hash. The *owner* is a Coinbase Smart Wallet.
- `remaining()` is the plan allowance only. Wallet balance is shown separately. It reads zero once the plan or
  the underlying wallet permission is revoked.
- Simulated stock fills: no stock token is ever bought or held.

## Specification

The build pack in [`docs/spec/`](docs/spec/README.md) (PRD, technical design, test plan, schedule) is the source of truth. Test IDs in code
match `Test-Driven-Build-Plan.md`.
