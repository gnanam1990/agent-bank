# Agent Bank — Stock Allowance

One owner account for many agents. The first release proves one promise on Base Sepolia: **replacing an
agent preserves the owner's remaining weekly allowance.** Fund a 20-unit weekly plan, let agent A spend 12,
hand over to agent B, and B can spend at most the 8 that remain.

Built for Base Stocks Maxxing (Agentic Stock Finance track). Testnet only; simulated stock fills.

**[Open the interactive replay](https://gnanam1990.github.io/agent-bank/)** · [Watch the 65-second demo](https://gnanam1990.github.io/agent-bank/Agent-Bank-Demo.mp4) · [Check the evidence](docs/REPLAY.md)

The public page replays Plan #2 without a wallet. Inspect the four transaction links, then try a different
request with the slider. The three refusal and skip examples are local simulations. The owner dashboard
and bank API run separately. No funds move when you open the replay.

## Status

| Slice | State |
| --- | --- |
| 1 · Wallet and permission | Done on a Base Sepolia fork with the real SpendPermissionManager and a Coinbase Smart Wallet. Plan contract deployed on live Base Sepolia at [`0xFfE5…07ec`](https://sepolia.basescan.org/address/0xffe55606a9e426371d98f8af88c199ea984907ec) (block 67,767,014); see [Deploy to Base Sepolia](#deploy-to-base-sepolia). |
| 2 · Plan and replacement | Contract done, tests B01–B08 pass. |
| 3 · Data and receipt integrity | Market-data reader and observation signer done (`services/market-data`): reads TSLAc live from Base Mainnet, skips with reasons, signs only live passing reads. The bank indexes `Spent` events into receipts with simulated paper fills and survives reorgs. |
| 4 · Interfaces and recovery | Bank API, indexer, webhooks, SDK, MCP adapter, owner dashboard and the scripted judge walkthrough done. The full story (A 12 → handover → B 10 refused → stale skip → B 8 → A refused) passes end to end on a local Base Sepolia fork with live TSLAc data. |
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
- `services/bank/` — the bank: Hono HTTP API, SQLite store (`node:sqlite`), relayer, indexer and webhook outbox
  - `src/api.ts` — owner sign-in, agents and API keys, plan/handover/revoke calldata, spend requests, receipts, statement, webhooks
  - `src/requests.ts` — agent spend pipeline: idempotency, per-plan serialization, policy refusals, market observation, simulate, relay, reconcile
  - `src/indexer.ts` — confirmed `Spent`/mandate events → receipts, paper fills, ledger postings and webhooks; reorg-safe
  - `scripts/demo.ts` — the scripted judge walkthrough (owner setup and the whole story)
- `packages/sdk/` — typed client (`BankClient`) that signs spend requests locally with the agent's key
- `services/mcp/` — MCP stdio server with `budget_lookup`, `spend_request` and `receipt_lookup` tools for an agent
- `apps/web/` — owner dashboard and public agent page

## Run

For the public replay, use Node 22.13+ with npm from the repository root.

```sh
npm ci
npm run verify:replay  # read-only historical Base Sepolia calls, no keys
npm run build:replay
python3 -m http.server 4173 --bind 127.0.0.1 --directory apps/web/dist
```

Open http://127.0.0.1:4173/. The normal dashboard build uses the same dist directory.
To test contracts, run `git submodule update --init` and `(cd contracts && forge test)`.

On Windows, Foundry is installed at `%USERPROFILE%\.foundry\bin` (not on PATH by default).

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

All TypeScript workspaces at once, from the repo root:

```powershell
npm install
npm run typecheck
npm test
```

### Bank and judge walkthrough

Copy `.env.example` to `.env` and fill it locally (never paste keys into chat). The bank needs
`RELAYER_PRIVATE_KEY` (gas only) and `OBSERVATION_SIGNER_PRIVATE_KEY`; it reads the plans address and start block
from `contracts/deployments/base-sepolia.json`, or from `PLANS_ADDRESS` and `INDEXER_START_BLOCK`.

```powershell
npm start -w @agent-bank/bank          # API on http://localhost:8787, indexer and webhook loops
```

The walkthrough plays the owner with `OWNER_PRIVATE_KEY` and the agents with `AGENT_A_PRIVATE_KEY` and
`AGENT_B_PRIVATE_KEY`. It creates the owner's Smart Wallet, signs in, registers `scout-a` and `scout-b`, creates a
20 test USDC weekly plan, then runs the story and prints every transaction link and receipt. Fund the wallet it
prints with test USDC from https://faucet.circle.com first.

```powershell
npm run demo -w @agent-bank/bank                        # setup + story
npm run demo -w @agent-bank/bank -- --step story         # story again on the saved plan
npm run demo -w @agent-bank/bank -- --step setup --fresh-plan
```

Agent API keys and the plan ID are kept in `services/bank/data/demo-state.json` (gitignored). The stale-data step
needs `ALLOW_FIXTURES=1`. On a weekend, the live market gate skips every request by design; for a rehearsal only,
`MARKET_SESSION_ALWAYS_OPEN=1` lifts the session check and marks every affected observation.

**Rehearsal on a local fork.** Start `anvil --fork-url https://sepolia.base.org --port 8546 --chain-id 84532
--block-time 2`, deploy with `deploy-base-sepolia.ps1 -Broadcast -EnvFile <fork env>`, point a separate env file
at the fork (`BANK_ENV_FILE` for the bank, `DEMO_ENV_FILE` for the demo), and pass `--rehearsal-fund` to the demo
so it funds the fork wallet. `--rehearsal-fund` refuses to run against anything but Anvil. Move the fork's
deployment record and `broadcast/…/84532` logs out of the repo afterwards: they are not Base Sepolia evidence.

### Owner dashboard and public agent page

```powershell
npm run dev -w @agent-bank/web         # http://localhost:5173, talks to VITE_BANK_URL (default http://localhost:8787)
```

The owner signs in with a browser wallet (the EOA that owns the Smart Wallet), sees the plan, remaining allowance,
every request with its reason, receipts with explorer links and paper fills, and the mandate history; creates
plans, hands a plan to another agent or revokes it (each a wallet transaction from the owner's own key); and manages
agents and webhooks. Each agent has a public page at `/agents/<handle>`.

### Agent MCP server

```powershell
npm start -w @agent-bank/mcp           # stdio; reads BANK_URL, AGENT_BANK_API_KEY, AGENT_PRIVATE_KEY, AGENT_PLAN_ID
```

Add it to an MCP client as a stdio command (`npx tsx services/mcp/src/server.ts`). The agent's key signs requests
inside that process and never goes to the bank.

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

**Current deployment** (from `contracts/deployments/base-sepolia.json`, recorded 2026-12-05):

| | |
| --- | --- |
| Plan contract | [`0xffe55606a9e426371d98f8af88c199ea984907ec`](https://sepolia.basescan.org/address/0xffe55606a9e426371d98f8af88c199ea984907ec) |
| Deploy transaction | [`0xb7585e62…f99dd4`](https://sepolia.basescan.org/tx/0xb7585e62a7c38968c842f39a1a8e2255bc269a326fcd2e3ed62eb1b8acf99dd4) in block 67,767,014 |
| SpendPermissionManager | `0xf85210B21cC50302F477BA56686d2019dC9b67Ad` |
| USDC (test token) | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Observation signer | `0x524bA2E62EB637c448e318563B1465cC9D3b2090` |
| Max observation age | 90000 seconds |

The bank reads this record at start-up. A dry run never touches it, but a successful `-Broadcast` run replaces
it, plan address and block included, and the bank then follows the new contract unless `PLANS_ADDRESS` is set.
A bank database is bound to one contract and refuses to start against another. After a redeploy, either point
`BANK_DB_PATH` at a new file, or keep the old contract by setting `PLANS_ADDRESS` and `INDEXER_START_BLOCK` to
its address and deploy block.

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

## Public demo on Render

[`render.yaml`](render.yaml) is a Render Blueprint for one web service. It builds the dashboard, then runs the
bank, which also serves the built dashboard (`DASHBOARD_DIR=apps/web/dist`) on its own origin. Page routes such
as `/agents/:handle` get the dashboard page, and `/health` and `/v1/*` stay the API. The dashboard is built with
`VITE_BANK_URL` set to Render's `RENDER_EXTERNAL_URL`. The bank's `BANK_PUBLIC_URL` (used in the sign-in message)
and `DASHBOARD_ORIGIN` default to the same URL.

1. In Render, choose **New → Blueprint** and connect this GitHub repository.
2. When asked, enter `RELAYER_PRIVATE_KEY`, `OBSERVATION_SIGNER_PRIVATE_KEY` (it must match the contract's
   observation signer) and `DEMO_PAYEE_ADDRESS`. They live only in Render, never in the repository.
3. Confirm the instance type. The bank's SQLite database sits on a 1 GB persistent disk at `/var/data`, and Render
   attaches disks only to paid instance types. The disk also limits the service to one instance, with a short
   pause on each deploy.

`RENDER_EXTERNAL_URL` stays the `onrender.com` URL even with a custom domain. To serve on a custom domain, set
`BANK_PUBLIC_URL` and `DASHBOARD_ORIGIN` to it and use it for `VITE_BANK_URL` in the build command.

The first start indexes the plan contract from its deploy block, 200 blocks per log read on the public RPC, so
plans and receipts appear only after that catch-up. Accounts, agents and API keys from a local bank database are
not carried over: sign in on the public URL and register the agents there.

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
