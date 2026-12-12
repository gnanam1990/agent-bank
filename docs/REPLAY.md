# Agent Bank · Stock Allowance

[Interactive demo](https://gnanam1990.github.io/agent-bank/) · [Video with captions](https://gnanam1990.github.io/agent-bank/Agent-Bank-Demo.mp4) · [Event data](base-sepolia-events.csv)

## What the demo proves

A replacement agent should inherit the unused part of the owner's weekly budget. On 9 December 2026, two signers spent against the same plan in period 0. The owner changed the signer between payments. Reading `remaining(2)` at each receipt block shows that replacing the agent preserved the 8 test USDC left.

| Base Sepolia transaction | Block | Test USDC left |
| --- | ---: | ---: |
| [Create plan #2](https://sepolia.basescan.org/tx/0xd88fcb8d65cd5a96ddaab4a90faf3e73ea0ecf3f3a5fc36bd16f36466698970a) | 69,399,479 | 20 |
| [A spends 12](https://sepolia.basescan.org/tx/0x882ac22bee89f8e3854e4be2b267988717beeb1e94510daf1f6760c84c192e5d) | 69,399,622 | 8 |
| [Replace A with B](https://sepolia.basescan.org/tx/0xe194d4219633345c77fe884369eb330be002746c479c82f9498d8e494cbad6b4) | 69,399,643 | 8 |
| [B spends 8](https://sepolia.basescan.org/tx/0x78ac8f6a3e83ee14d1718b32e507bb0280ac837dc8b5040ac23681fb6a069400) | 69,399,733 | 0 |

The 10-unit refusal, stale-price skip and old-key refusal are policy illustrations. They have no transaction links. The public slider checks those same three conditions with the state immediately after handover. It does not sign, broadcast or check current market data.

## Reproduce the evidence

Run `npm ci` and `npm run verify:replay` from the root with Node 22.13+. For rate limits, set `BASE_SEPOLIA_RPC_URL` to an RPC supporting historical reads. The [verifier](../scripts/verify-replay.ts) checks chain 84532, receipt status, emitting contract, plan ID, signer rotation, amounts, period, NAV and remaining allowance. It also replays each spend as a read-only call with the new Builder Code suffix.

Payments used [StockAllowancePlans](https://sepolia.basescan.org/address/0xffe55606a9e426371d98f8af88c199ea984907ec) and test USDC. The signed observations refer to [TSLAc](https://basescan.org/address/0xb2000000000000000000001e800a7f5189430cD0) on Base Mainnet (8453) and its [NAV feed](https://basescan.org/address/0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4), round 36893488147419105160. Both spends recorded a NAV of $358.19403580. Dividing 12 and 8 by that price gives simulated quantities of approximately 0.0335 and 0.0223 TSLAc. No equity or stock token changes hands.

## Campaign activity

The [contract logs](https://base-sepolia.blockscout.com/address/0xffe55606a9e426371d98f8af88c199ea984907ec?tab=logs) checked on 12 December show nine successful plan-event transactions, including four plans, two handovers and three spends totalling 32 test USDC. Two owner wallet addresses appear across the four plans. These are test activity figures. They cannot establish a count of people, holders, production volume or adoption. The CSV counts each distinct transaction emitting a plan event once and excludes deployment, wallet setup, off-chain decisions and private data.

The Agent Bank Builder Code is `bc_kuedkyk6`. The example environment and Render blueprint configure it for future relayed spends. The recorded transactions predate registration. The historical simulations test suffix compatibility and do not create attribution or new payments.

## Work shipped during Stocks Maxxing

From 5–12 December 2026 the repository added the plan contract, signed price gate, receipt indexer, API, SDK, MCP tools, owner dashboard, 3D Stock Mall and interactive replay. The project integrates existing Coinbase Smart Wallet and SpendPermissionManager contracts, the Base tokenized stock data sources and libraries including OpenZeppelin, viem, React and Three.js. The replay and captioned video use the project's own models and animation code. The demo has one stock reference, no project token and no production trading.
