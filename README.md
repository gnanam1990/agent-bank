# Agent Bank — Stock Allowance

One owner account for many agents. The first release proves one promise on Base Sepolia: **replacing an
agent preserves the owner's remaining weekly allowance.** Fund a 20-unit weekly plan, let agent A spend 12,
hand over to agent B, and B can spend at most the 8 that remain.

Built for Base Stocks Maxxing (Agentic Stock Finance track). Testnet only; simulated stock fills.

## Status

| Slice | State |
| --- | --- |
| 1 · Wallet and permission | Done on a Base Sepolia fork with the real SpendPermissionManager and a Coinbase Smart Wallet. Deploy script ready and dry-run against live Base Sepolia; live deploy pending a funded deployer. |
| 2 · Plan and replacement | Contract done, tests B01–B08 pass. |
| 3 · Data and receipt integrity | Market-data reader and observation signer done (`services/market-data`): reads TSLAc live from Base Mainnet, skips with reasons, signs only live passing reads. A TS-signed observation settles a debit in Foundry. Receipt rendering waits for the dashboard (slice 4). |
| 4 · Interfaces and recovery | Not started. |
| 5 · Arc and CCTP | Not started. |

## Layout

- `contracts/` — Foundry project
  - `src/StockAllowancePlans.sol` — plans, agent handover, weekly cap, signed requests and observations
  - `src/BaseSepolia.sol` — verified Base Sepolia addresses
  - `test/StockAllowancePlans.t.sol` — acceptance tests B01–B08, D02/D03 (contract side)
  - `test/fork/` — the same flow against real Base Sepolia contracts
  - `test/ObservationSignerCompat.t.sol` — a TypeScript-signed observation settles a debit on the contract
- `services/market-data/` — TypeScript (viem, zod, vitest) market-data reader and observation signer
  - `src/catalog.ts` — Coinbase tokenized-stocks catalog and NAV-feed mapping, joined by address
  - `src/feed.ts` — NAV feed and oracle-registry reads, pinned to one Base Mainnet block
  - `src/policy.ts` — skip reasons: paused, missing or future timestamp, stale, non-positive price, incomplete round, closed session
  - `src/observation.ts`, `src/service.ts` — EIP-712 observation bound to plan, request, version and asset; fixtures are never signed
  - `src/paper.ts` — simulated quantity = spend ÷ per-token NAV (no second multiplier, D04)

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

Market-data service (Node 22+):

```powershell
cd services/market-data
npm install
npm test                       # unit tests on pinned fixtures
$env:MARKET_DATA_LIVE = '1'; npm test   # adds the live Base Mainnet probe
npm run observe -- read        # live read + decision, no keys needed
npm run observe -- sign --plans <plans contract> --plan 1 --request <32-byte id> --version 1
npm run fixtures:contracts     # regenerate contracts/test/fixtures/ts-observation.json
```

`sign` reads `OBSERVATION_SIGNER_PRIVATE_KEY` from the repo's local `.env` and refuses to sign skips and fixtures.

## Market data

- **Source.** TSLAc (`0xb200…0cD0`) on Base Mainnet, NAV feed `0xFaf8…DCb4` (Chainlink AggregatorV3, 8 decimals) and the
  Onchain Oracle Registry `0x3f3E…5CaD`, whose `getOracleParams(token)` returns `(multiplierWad, paused)`. The registry
  signature was decoded from bytecode and checked against SNDKc (multiplier 8) because the docs do not publish it.
  The pinned feed must match the official `nav-feeds` mapping or the run skips with `feed_mismatch`.
- **Policy.** The feed answer is the per-token NAV and already includes the multiplier. A read is skipped when the
  feed is paused, the price is not positive, the round is incomplete, the source timestamp is missing, in the future
  or older than 25 hours (24-hour heartbeat plus margin), the RPC's latest block is more than 60 s from the service
  clock (stuck node), or it is the weekend in New York. The RPC's own chain ID must be 8453. Holidays are not
  modelled; the freshness limit catches a feed that stopped. Deploy the plan contract with `MAX_OBSERVATION_AGE`
  of at least 90000 seconds to match.
- **Signing.** The observation's expiry is the earlier of now + TTL (default 300 s) and the end of the freshness
  window. The catalog's HTTP `nav_price` is reported beside the on-chain reading as a separate fact and is never signed.
  Only readings whose source is exactly `live` and carry no fixture label are signed; anything else fails closed.
  The signer re-checks source chain, token and pinned feed itself, so no caller can bypass the pipeline's pinning.
- **Not gated.** The catalog's `paused_features` are B20 token-level pauses (transfer, mint, burn, seize); they are
  reported, while the price gate is the registry pause. The signer will sign for any plan and request ID it is
  given; that is safe because a debit still needs the current agent's signature, but it means the signer is an
  availability gate, not an authorization.

## Deploy to Base Sepolia

```powershell
./scripts/deploy-base-sepolia.ps1                     # dry run against live Base Sepolia, sends nothing
./scripts/deploy-base-sepolia.ps1 -Broadcast          # deploy
./scripts/deploy-base-sepolia.ps1 -Broadcast -Verify  # deploy and verify on Basescan
```

The wrapper loads the repo's `.env` for that run only and restores the environment afterwards. Keys travel by
environment, never on the command line. Fill `.env` from `.env.example`:

- `DEPLOYER_PRIVATE_KEY`: a wallet holding a little Base Sepolia ETH (the dry run estimated about 3.0M gas,
  roughly 0.00003 ETH). It pays gas and gets no authority over plans.
- `OBSERVATION_SIGNER_ADDRESS`, or `OBSERVATION_SIGNER_PRIVATE_KEY`, from which only the address is used. It must
  differ from the deployer.
- `MAX_OBSERVATION_AGE`: optional, default 90000 seconds. The script refuses anything below the market-data
  service's 25-hour window or above 7 days.

`contracts/script/DeployStockAllowancePlans.s.sol` refuses the wrong chain, missing manager or USDC code, a zero
signer or a signer equal to the deployer. After a broadcast, the wrapper records the deployment in
`contracts/deployments/base-sepolia.json` only if the receipt shows success and the contract read back from the
chain has the expected manager and USDC. Foundry's broadcast log sits alongside it. A dry run with no keys in
`.env` simulates with throwaway keys. The whole broadcast path was rehearsed on a local Anvil fork of Base Sepolia.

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
