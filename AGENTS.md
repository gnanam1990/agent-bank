# Working in Agent Bank

Read [README.md](README.md) for the product, [docs/REPLAY.md](docs/REPLAY.md) for evidence and [docs/AGENT-INTEGRATION.md](docs/AGENT-INTEGRATION.md) for runtime tools. This file is for contributors and coding agents. The build pack under `docs/spec/` includes future work.

## Start from the repository root

Use Node.js 22.13+ and npm workspaces. Install once with `npm ci`. Use the committed lockfile. TypeScript uses ESM. Use explicit .js imports in NodeNext workspaces.

| Change | Entry points | Focused test |
| --- | --- | --- |
| Contract limits and agent rotation | [StockAllowancePlans](contracts/src/StockAllowancePlans.sol) | `cd contracts && forge test` |
| TSLAc feed, freshness and signing | [Market data](services/market-data/src/) | `npm test -w @agent-bank/market-data` |
| Auth, requests, receipts and recovery | [Bank](services/bank/src/) | `npm test -w @agent-bank/bank` |
| Wire formats, signatures and retries | [SDK](packages/sdk/src/) | `npm test -w @agent-bank/sdk` |
| Agent-facing tools | [MCP](services/mcp/src/tools.ts) | `npm test -w @agent-bank/mcp` |
| Dashboard, mall and public replay | [App](apps/web/src/App.tsx) · [Replay](apps/web/src/replay/) | `npm test -w @agent-bank/web` |

## Keep these properties intact

- Spending belongs to the plan and period. Rotating the agent changes the signer and version while preserving consumption. The regression case is 20 → 8 → 8 → 0.
- Bind signatures to the correct chain, contract, plan, version and request. A retry of one intent keeps its idempotency key. Only count confirmed, canonical events once.
- Store test USDC as integer base units with six decimals. The Base Mainnet price is per token. Apply the multiplier only where the data source requires it. A paper fill never represents custody.
- Keep owner and agent access scoped. A former signer may read a previously assigned plan. It cannot spend after replacement.
- Never sign fixture data. Keep secrets out of source, logs, screenshots and browser bundles. Use disposable test credentials for local development. Treat broadcast, wallet actions and paid deployment as separate from tests.
- Keep the public replay free of wallet and private bank dependencies. If changing [plan.json](apps/web/src/replay/plan.json), rerun the verifier and reconcile the story, tests, video and receipt table. Keep policy examples labelled.
- After changing the contract interface, build with Forge and run `npm run gen:abi -w @agent-bank/bank`. Review the generated diff against the deployed version.

## Verify changes

```sh
npm run typecheck
npm run coverage --workspaces --if-present
npm run build -w @agent-bank/web
npm run build:replay
git submodule update --init
(cd contracts && forge test)
```

The dashboard builds into `apps/web/dist`. Keep the static replay in `apps/web/replay-dist` so neither build replaces the other. For GitHub Pages, [the workflow](.github/workflows/replay.yml) runs the replay build. For a bank deployment, build the normal dashboard.

The default suite skips network-dependent checks. To include them, use the following POSIX shell commands with network access. The fork runs locally.

```sh
MARKET_DATA_LIVE=1 npm test -w @agent-bank/market-data
(cd contracts && BASE_SEPOLIA_RPC_URL=https://sepolia.base.org forge test)
npm run verify:replay
```

Report skipped checks and distinguish local tests, read-only simulations and public receipts. For web changes, also check the replay without a wallet, at mobile width and with reduced motion.
