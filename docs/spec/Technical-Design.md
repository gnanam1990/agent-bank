# Agent Bank — Technical Design Document

**Design baseline · 5 December 2026.** One owner account spans Arc and Base. The first implementation milestone is a Base Sepolia Stock Allowance. The account, permissions, approval inbox and private statement are shared across the wider product. Product scope and sequencing are in the [PRD](Agent-Bank-Product-PRD.md). Executable outcomes for implementers are specified in the [test plan](Test-Driven-Build-Plan.md).

## 1. Architecture and ownership

```mermaid
flowchart LR
    W[Owner dashboard and wallet] --> API[Account API]
    AG[Agent runner or business app] --> SDK[SDK or MCP adapter]
    SDK --> API
    API --> DB[(Private account database)]
    FEED[Base Mainnet reference feed] --> OBS[Demo observation signer]
    OBS --> AG
    W -->|Sign plan or handover| BASE[Base Sepolia plan contract]
    AG -->|Execute authorized request| BASE
    W -->|Approve settlement| ARC[Arc invoice allocation]
    ARC -. Optional USDC funding via CCTP .-> DEST[Owner's Base wallet]
    BASE --> IDX[Chain event indexer]
    ARC --> IDX
    DEST --> IDX
    IDX --> DB
    DB --> OUT[Webhook delivery worker]
    OUT --> APP[Subscribed systems]
```

Proposed stack: TypeScript for the web app, REST API, agent runner and chain adapters, PostgreSQL for private workflow data and Solidity for the two chain contracts. Start with one application repository, one API and one worker process. Use Foundry for contract tests, a TypeScript unit runner for policy and amount calculations, and Playwright for owner flows. A later Python SDK speaks the same HTTP contract. Use integer base units for token movement, decimal strings over HTTP and UTC for all policy boundaries.

| Component | Authority |
| --- | --- |
| Owner wallet | Proves control of each linked address and signs plan terms, agent changes and permitted asset operations. Linking a wallet to a handle alone gives no spending authority. |
| Agent and adapters | Read scoped data, submit requests and perform only owner-authorized actions. The public handle provides discovery. Financial execution uses a verified signer and an active mandate. |
| Plan contract and permission manager | Enforce the funded wallet's spend permission, plan terms, eligible signer, amount consumed and replay protection at execution. |
| Market-data service | Reads Base Mainnet data and signs a short-lived observation usable by the Sepolia demo contract. Record this service as a trusted component of the demo. Its key grants no owner or agent authority. |
| API, indexer and worker | Preserve private intent and immutable chain evidence. Only confirmed on-chain movements produce settled entries. A webhook reports a committed change. |

## 2. Base contract and a complete run

**Owner action.** Create a plan using a supported smart wallet. Make the plan-execution contract the spender on one scoped wallet permission. Bind the permission hash to one plan and validate account, spender, token, period, allowance, start and expiry. The owner chooses the demo payee, permitted stock reference and weekly cap. Keep the spender stable when signers change. [Coinbase Spend Permissions source](https://github.com/coinbase/spend-permissions/blob/e0004e63edc4e17de7aa978293800ac7a16892e5/src/SpendPermissionManager.sol)

| Contract operation | Required behavior |
| --- | --- |
| Create plan | Authenticate owner, validate permission binding and fixed demo configuration, initialize stable plan ID, immutable UTC anchor, first signer and version. |
| Replace agent / revoke plan | Only the owner changes authority. Record old and new signer or revocation, increment version and keep prior period consumption. A complete wallet-level revoke disables future draws through that permission. |
| Execute request | Authenticate the currently authorized signer and bind plan version, stock identity, amount, expected period, recipient, expiry and request ID. Recompute the period from block time and reject a request from an earlier period. Validate the observation. Atomically consume capacity, mark the request used, draw the test tokens through the manager and forward them to the fixed recipient. A failed transfer reverts the whole operation. |
| Read state | Return plan terms, version, consumed amount and remaining cap for the period. The dashboard separately displays available wallet funds and any commitments. |

For this demo, use one stock and one allowlisted test USDC token. Define the period as a half-open interval starting at the owner's immutable anchor, with 604800 seconds per week. Effective executable amount is bounded by the remaining plan cap, remaining wallet permission, free funded balance and any applicable fee budget. A skip or rejected simulation consumes zero. Fiscal or calendar-week alignment is a later product choice.

**Market data.** Pin the source chain and stock contract. Join the official catalog to its mapped feed by address. Check the registry pause state, applicable market session, observed price, source timestamp and freshness against the visible policy. Carry the original source timestamp through the cache. Bind the signed observation to the Sepolia contract, plan, request, asset, version, feed round and expiry. Calculate paper units from the test spend and multiplier-adjusted reference price, preserving decimal precision. Round only for display. Keep the simulated quantity outside asset balances and out of credit history. [Base stock integration](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks)

**Expected walkthrough.** The owner sets 20 test USDC per week. A's confirmed debit of 12 leaves 8. The owner rotates A to B. B's 10-unit request is refused. A fresh eight-unit request from B can close the period at 20. The historical receipt identifies A for the first debit. UI labels distinguish live source data, real testnet movements and simulated stock fills. A recorded fresh-data run and a clearly marked stale fixture let weekend viewers inspect both outcomes.

## 3. Durable data and accounting

| Record | Durable identity and key fields |
| --- | --- |
| Account, profile, wallet link | Owner account ID, stable agent ID, unique handle, network and address, verified-at time, link status. A signer rotation preserves the profile and historic mandate versions. |
| Plan and mandate | Network + contract + plan ID, owner, signer, role, allowed asset and payee, period anchor, expiry, permission hash, version and revocation state. |
| Request and decision | Owner, plan, request ID, idempotency key, normalized payload hash, requested amount in base units, mandate version, decision and reason. Enforce uniqueness on owner + operation + idempotency key. Return a conflict if an existing key has different input. |
| Obligation and reservation | Invoice, job or order ID, responsible owner, approved maximum, principal already paid, reserved amount and in-flight amount. A handover reassigns work on the same obligation. |
| Observation and execution | Source chain/asset, feed, round, value, source time, pause assessment, observed-at time, fixture marker, signature expiry. Associate each execution attempt and chain hash with its original request. |
| Receipt and postings | Chain ID, transaction hash, log index, canonical block hash, amount, asset, source and destination. One logical movement may have several logs. Persist the mapping to one balanced set of postings. |
| Bridge and notification | Source domain, destination domain, token, unique message reference, source transaction, destination transaction, attestation state, actual fee. Outbox stores event ID, owner, sequence, payload version, attempt count and delivery state. |

For each asset at each custody location, confirmed units held equal available + reserved + held-pending. Moving units among those buckets leaves the total held unchanged. After a confirmed source debit the amount leaves held funds. Carry the net transfer as in transit until destination credit. Reconcile fees separately. The system may promise protected reserves only for funds its wallet or contract controls. Refresh external-wallet balances and recheck allocation at execution.

## 4. API, SDK, MCP and notifications

The following routes are proposed for implementation. Authenticate every route. Derive owner and permitted agents from the caller's verified scope. Return large integer quantities as strings and identify chain, asset and decimal scale.

| Operation | Contract |
| --- | --- |
| `GET /v1/plans/{id}` | Authorized caller reads current terms, agent, remaining amount, source block and confirmation state. |
| `POST /v1/requests` | Accept plan, purpose, amount, asset, payee and expiry with an idempotency key. Return a stable request ID, decision status and owner review URL when required. A duplicate with identical input returns the original resource. |
| `POST /v1/plans/{id}/handover` | Owner requests a prepared wallet action specifying successor, current version and expiry. The active signer changes only after chain confirmation. |
| `GET /v1/requests/{id}` | Return current decision, pending action and authorized receipt links. Unknown chain outcome remains pending reconciliation. |
| MCP and SDK | Provide budget lookup, spend request and receipt lookup over the same REST API. Scope tool results to the calling agent's assignment. MCP and SDK carry the same idempotency key on retry. |
| Signed webhooks | Publish versioned `payment.settled`, `plan.skipped` and `mandate.changed` after the database transaction commits. Include event ID, timestamp, owner-scoped resource reference and signature. Support at-least-once delivery, signature-key rotation and authenticated status lookup after missed or out-of-order events. |

**Recovery.** Track submitted, included and confirmed states separately. Commit receipt projection, ledger postings and an outbox row in one database transaction. Resume indexing from the last verified block with an overlap window. Reconcile canonical block hashes and mark superseded receipts or append correcting postings if the chain view changes. On timeout, query the transaction and contract request ID before permitting a replacement attempt. Failed notification delivery retries the notification only.

## 5. Arc and CCTP milestones

**Arc invoice settlement.** Owners deposit supported test USDC into an owner-scoped allocation. Enforce the invoice ceiling and reservations on-chain. Apply partial advances and settlements by stable invoice and request IDs. A 100-unit invoice with 30 settled permits at most another 70, including pending payments. A withdrawal can use only the available bucket. Keep sensitive invoice descriptions off-chain. Arc's native and ERC-20 USDC interfaces expose the same balance at different scales. Normalize once at ingestion and retain the original unit representation. [Arc EVM differences](https://docs.arc.io/arc/references/evm-differences.md)

**Arc → Base funding.** Use Circle's supported native-USDC test route. Validate the environment, token, source/destination domains, owner-selected destination, fee and amount before confirmation. Progress from approved to source-confirmed to awaiting attestation to destination-confirmed. Stuck operations enter reconciliation with the source receipt. Destination replay can credit only once. After arrival independently recheck the Base mandate. If it expired, show the user's destination funds and the unpaid obligation together. [Circle domains](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) · [Contract registry](https://developers.circle.com/cctp/references/contract-addresses)

## 6. Later features and production decisions

| Feature | Design boundary and implementation prerequisite |
| --- | --- |
| Real merchant purchases, x402 and Kite | Bind quote, merchant, payer, asset, maximum and expiry. Match payment to delivery and refunds separately. A Passport session has its own funded location and limits. |
| Swaps and scheduled purchases | Preview quote, fees, minimum received and expiry. Reconcile fills and cancellation acknowledgments. A scheduler run has a unique occurrence ID. |
| Operational trust and credit | Version evidence and attribution per agent, borrower and comparable exposure. Separate matured repayments from job completion. Public profile shows the approved aggregate. Limit access to detailed statements. |
| Lending and income | Model signed offers, liquidity, principal, accrued interest, collateral, due dates, partial repayment, recovery source and realized income distributions. Ship only after operator, underwriting, liquidity and market-specific decisions are resolved. |
| Bank-only assistant | Retrieve only authorized records. Attach receipts to explanations. Signing, limits, settlement and corrections stay under deterministic controls. |

**Decisions before the first deployment.** Confirm wallet compatibility, test-token addresses and decimals, supported RPCs, market-session policy, maximum quote age and the demo signing key. Register the project Builder Code before recording attribution evidence. Put test and production settings in distinct environments. Keep signing secrets out of application logs, browser bundles and fixtures. Public pages expose handle, photo, trust level and approved repayment summary. Private reads require account authorization. Public-chain addresses and amounts remain observable.

**Release evidence.** Produce a tagged commit, target chain, deployed contract address, explorer receipts, labelled data source and reproducible test results. Record which custody route actually shipped. The research plan documents the owner-funded test-vault fallback if wallet-native permissions cannot be demonstrated in time. That fallback requires its own withdrawal and accounting tests. [Research and release plan](Agent-Bank-Research-and-Build-Plan.md)
