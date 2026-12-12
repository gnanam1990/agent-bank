# Agent Bank · Stock Allowance

**Switch AI agents without resetting the weekly budget.** If one agent spends 12 of a 20 test USDC allowance, its replacement can spend at most 8 that week. The owner can change agents or revoke the plan at any time.

[Try the interactive demo](https://gnanam1990.github.io/agent-bank/) · [Watch the 65-second video](https://gnanam1990.github.io/agent-bank/Agent-Bank-Demo.mp4) · [Verify the receipts](docs/REPLAY.md) · [Connect an agent](docs/AGENT-INTEGRATION.md)

[![Two robot scouts in the Stock Mall illustrating an agent handover](apps/web/public/agents/scouts-handover-poster.jpg)](https://gnanam1990.github.io/agent-bank/)

Built for **Base Stocks Maxxing · Agentic Stock Finance**. Payments use **test USDC on Base Sepolia**. The system reads a TSLAc reference price from Base Mainnet to calculate a simulated stock quantity. It never buys, holds or sells stock.

## Try it in a minute

1. Open the [replay](https://gnanam1990.github.io/agent-bank/) without signing in. Watch which Scout controls the plan and how much remains.
2. Under **Plan history**, compare the receipts immediately before and after the handover. Both show the same plan ID. Check the remaining allowance at each block with the verifier below.
3. Under **Try the handover**, change 10 to 8. Then select **Stale price** or **Use Scout A’s key**. The simulator explains each outcome without sending a transaction.

### What happened on 9 December 2026

| Plan #2 | Authorized agent | Weekly allowance left | Evidence |
| --- | --- | ---: | --- |
| Owner sets a 20 test USDC cap | Scout A | 20 | [Create plan](https://sepolia.basescan.org/tx/0xd88fcb8d65cd5a96ddaab4a90faf3e73ea0ecf3f3a5fc36bd16f36466698970a) |
| A spends 12 | Scout A | 8 | [First debit](https://sepolia.basescan.org/tx/0x882ac22bee89f8e3854e4be2b267988717beeb1e94510daf1f6760c84c192e5d) |
| Owner appoints B | Scout B | 8 | [Handover](https://sepolia.basescan.org/tx/0xe194d4219633345c77fe884369eb330be002746c479c82f9498d8e494cbad6b4) |
| B spends the remaining 8 | Scout B | 0 | [Final debit](https://sepolia.basescan.org/tx/0x78ac8f6a3e83ee14d1718b32e507bb0280ac837dc8b5040ac23681fb6a069400) |

The public site replays these four transactions and labels three additional policy simulations. The [owner dashboard and bank API](docs/OPERATIONS.md#bank-and-judge-walkthrough) run separately. The GitHub Pages site has no wallet sign-in, private API or live payment service.

## How spending works

- **The owner** uses a Coinbase Smart Wallet to approve a weekly allowance, a stock reference and a fixed payee. The amount is a limit. The wallet still needs a sufficient test USDC balance.
- **The current agent** signs a request locally. The bank checks the plan and obtains a separate signed market observation. A stale or unavailable price stops the request before settlement.
- **The contract** checks both signatures, the request ID, plan version and remaining allowance. A handover increments the version so old signatures expire while spending stays recorded against the same plan and week.
- **The indexer** turns confirmed events into receipts. The stock quantity is a paper calculation using the recorded price. A request can be pending, refused or skipped without a confirmed debit.

[Contract on Base Sepolia](https://sepolia.basescan.org/address/0xffe55606a9e426371d98f8af88c199ea984907ec) · [Deployment record](contracts/deployments/base-sepolia.json) · [Market data checks](docs/OPERATIONS.md#market-data) · [Trust assumptions](docs/OPERATIONS.md#trust-model-and-limits)

## Run locally without keys

Use Node.js 22.13 or newer and npm. The replay works without Foundry or a wallet.

```sh
git clone https://github.com/gnanam1990/agent-bank.git
cd agent-bank
npm ci
npm run build:replay
python3 -m http.server 4173 --bind 127.0.0.1 --directory apps/web/replay-dist
```

Open [localhost:4173](http://127.0.0.1:4173/). Python 3 serves the static files. Stop it with Ctrl+C. To independently check the historical receipts and balances, run the following from a second terminal in the repository root.

```sh
npm run verify:replay
```

Expected balances are **20 → 8 → 8 → 0**. The verifier uses read-only RPC calls and also simulates the recorded spends with the new Builder Code. It sends no transactions. If the public endpoint limits historical reads, set `BASE_SEPOLIA_RPC_URL` to an archive-capable Base Sepolia endpoint.

## Choose a path

| I want to… | Start here |
| --- | --- |
| Run the bank and owner dashboard | [Setup, keys, deployment and recovery](docs/OPERATIONS.md) |
| Check a budget or fetch a receipt from an AI agent | [MCP, TypeScript and HTTP examples](docs/AGENT-INTEGRATION.md) |
| Inspect testnet activity and prices | [Proof and methodology](docs/REPLAY.md) · [Event CSV](docs/base-sepolia-events.csv) |
| Change the code or run tests | [Contributor and coding agent guide](AGENTS.md) |
| Review planned features | [Design archive](docs/spec/README.md) |

The current release supports one stock reference, TSLAc. Arc, CCTP and production trading are outside this release.
