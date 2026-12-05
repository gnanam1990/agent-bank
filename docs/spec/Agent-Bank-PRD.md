# Agent Bank | Product requirements for v1

**Target event** — Binance Wallet × BNB Chain Agent ID Hackathon  
**Status** — Agreed product scope, pending implementation and deployment  
**Target award** — Agent Application Innovation Award  
**Submission deadline** — 9 December 2026, 1:30 PM IST (08:00 UTC). [Official announcement and rules](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)

## 1. Product promise

An owner opens one account, allocates demo funds and gives an identified agent permission to request spending. Before approving anything, the owner can see how much is free, which commitments protect the rest and what will happen if the agent is replaced.

Consider a personal agent that sees 100 tokens and asks for 25 for a subscription. Rent already needs 70, and a purchase is awaiting settlement for 10. The owner sees **20 available**, can reduce the request to 20, and can open either commitment to see where the money went. The same calculation protects a trading order and a supplier invoice.

**What makes the demo worth building.** Owner approvals and payment tracking already exist in products such as AgentBank. Our differentiator is that a commitment belongs to the owner's account and survives agent replacement. A judge can revoke an agent during an open order, authorize a successor and verify exactly when the reserved money becomes available again. [AgentBank developer guide](https://agentbank.so/for-developers)

## 2. First release

| Build and demonstrate live on BNB Chain | Simulate and label in the interface |
| --- | --- |
| Agent ID holder verification, account creation, agent permissions and revocation | Merchant checkout and merchant acknowledgments |
| Owner-funded allocation of a single demo token, spend requests, approvals, reservations and owner-confirmed payments or withdrawals | Exchange order placement, fills and cancellation acknowledgments |
| Invoice balance, duplicate-payment protection, replacement-agent handover and links to confirmed transactions | Example rent, subscription and supplier invoice data |

Use a clearly marked demo token with no redemption promise. A simulator can report an outcome for its own demo order. It cannot debit the account, change the payee or authorize an asset transfer. The dashboard covers only the tokens deposited into the app contract. Network gas is displayed separately.

## 3. Identity, permissions and account flow

| Actor | Allowed actions |
| --- | --- |
| Owner | Create an account, fund it, authorize or revoke agents, review requests, confirm payments and withdraw available funds to their own wallet. |
| Authorized agent | Submit a request for an allowed purpose and payee within its mandate, view its own request status and submit a cancellation request. |
| Replacement agent | Act under a fresh owner mandate, see the status of assigned work and request only the amount still due. |
| Visitor | View a public agent profile and the clearly labelled demo walkthrough. |

1. **Open.** The owner connects through a supported wallet flow. An agent holder signs from their own wallet to link a public profile. The contract checks the official Agent ID registry for that signer. The owner binds a mandate to the holder address with permitted actions, payees, an amount cap and expiry. The app records the mandate version. A display name or photo grants no authority.
2. **Fund.** The owner reviews the contract address, token and amount, then confirms a deposit. The contract credits that owner's allocation once settlement is confirmed. Operators have no withdrawal right over user allocations.
3. **Request.** An authorized agent specifies the amount, payee, purpose, expiry and a stable obligation reference. The owner gets an inbox item showing the request and the balance that would remain. A request alone reserves zero.
4. **Decide.** The owner approves, reduces or declines. Approval reserves the exact approved amount. The contract checks available funds and the current mandate at execution, including when two approvals arrive together. A declined or expired request cannot execute.
5. **Pay or withdraw.** The owner sees the destination, exact amount and estimated gas before confirming. A payment uses its own approved commitment. A withdrawal uses free funds only. Each confirmed movement gets a receipt. Rejecting a wallet prompt leaves the last confirmed state visible.
6. **Revoke or replace.** The owner can revoke an agent even with work in flight. The old mandate immediately loses authority over new actions and unapproved requests. Existing commitments remain attached to the account and original obligation. The owner can finish or cancel them under the settlement rules. The successor needs its own verified holder and a new mandate.

The official on-chain holder check is `balanceOf(signer) > 0` on `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`. Every agent action also requires the exact signer permitted for that owner and a current mandate. One user can claim one non-transferable Agent ID. Personal, trading and organization are roles in the app. The handover demo requires two consenting holders with distinct IDs. [Organizer developer resources](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)

## 4. How the balance works

For one owner and one token, **contract-held allocation = available + reserved + pending**. Each token belongs to exactly one bucket. All three values come from the same confirmed chain state.

| Bucket | Meaning | When it changes |
| --- | --- | --- |
| Available | Amount the owner can withdraw or commit now | Increases on deposit or confirmed release. Decreases on a reservation or withdrawal. |
| Reserved | Money the owner approved for a specific obligation | Moves to pending when execution starts. An unused reservation can return to available after safe cancellation. |
| Pending | Execution has started and the corresponding tokens are still held in the contract | Confirmed payment reduces pending and the held allocation together. An acknowledged cancellation releases only the unfilled amount. |

A wallet prompt or a broadcast transaction gets a separate UI status. Refreshing the page or retrying a transaction reconstructs the last confirmed balance. A timeout on an external order leaves the commitment open until its outcome is known. If tokens have already left the contract, its held allocation must reflect that debit even while a merchant acknowledgment is outstanding.

## 5. Demo script and acceptance criteria

Use the same deployed contract and balance rules for all three scenarios. Each scenario starts from a separately labelled example account or allocation.

| Scenario | Judge action | Observable pass condition |
| --- | --- | --- |
| Personal agent | Start with 100 held, 70 reserved for rent and 10 pending. Request 25 for a subscription. Reduce it to 20 and approve. | The interface explains the 20 limit. Full approval fails on-chain. Reduced approval yields 0 available, 90 reserved and 10 pending. A withdrawal of 1 fails. |
| Trading agent | Start with 100 available. Commit 60 to a simulated order. Revoke the agent while the order is open. Authorize a second holder and request cancellation. | Only 40 is free throughout the handover. The old agent cannot act. The successor cannot reuse the 60. The cancellation acknowledgment releases the 60 exactly once if nothing filled. If 15 settled, only 45 returns and 85 is free. |
| Organization agent | Open an invoice for 100 with a confirmed advance of 30. Replace the purchasing agent. Have the successor request the remainder, then replay the final receipt. | The owner sees the advance and 70 due. The contract refuses a second advance or an amount above 70. One owner-confirmed payment closes the invoice. Replaying its receipt creates no additional debit. |

**Release checks**

- A real holder can complete onboarding and submit a request. A wallet without an ID, another owner's agent and a revoked signer all fail the protected contract action.
- Two approvals racing for the last 20 can reserve at most 20 in total. Editing a payee or increasing the amount requires a fresh owner approval.
- The owner can withdraw the full available amount, obtain a transaction receipt and refresh to see the same balance. A failed transaction creates no settled receipt.
- Reconnecting, replacing an agent, replaying an acknowledgment or reopening an invoice preserves its payment history. The audit trail identifies the agent and the owner decision for each obligation.

## 6. Screens and privacy

| Screen | What the user needs |
| --- | --- |
| Home | Available to spend, reserved, pending and **Why this amount?** opening the underlying commitments. Fund and Withdraw show a preview before the wallet opens. |
| Approvals | Agent photo and handle, reason, verified payee, amount, expiry and available balance after approval. Approve, reduce or decline in one place. |
| Agent profile | Unique app handle, photo, Agent ID holder verification and initial trust level **New**. Public repayment summary reads **No loan history**. |
| Activity and handover | An owner-only statement groups each request, decision, payment and receipt under the same obligation. Revocation preview lists outstanding work and its current owner. |

Keep balances, statements, invoice descriptions and counterparties off public profile pages. Authorize access to private application data. Keep sensitive descriptions off-chain and use opaque references for obligations. Public blockchain amounts, addresses and transactions remain observable and can be correlated. The profile must explain that boundary before the user publishes it.

## 7. Launch and submission

1. **First integration check.** Verify a genuine holder can sign a supported contract call, the registry recognizes the signer and a different holder cannot use the same mandate. Confirm replacement with a second consenting holder before building the demo around it.
2. **Publish the working flow.** Deploy to BNB Chain, verify contract source on BscScan, publish source code and disclose contract owner permissions. Use the official wallet confirmation flow. Keep credentials and pairing codes out of the app and server. Show a risk notice in the trading scenario.
3. **Open holder onboarding early.** Offer a meaningful first action, such as linking an Agent ID and creating a scoped spend request. Track distinct confirmed holder addresses interacting with the submitted contracts during the submission window. The Innovation Award requires a live product and at least **30** such addresses. Record the observed count separately from the target.
4. **Submit one project.** Provide the public website, project name, verified contract addresses and description of how Agent ID enforces permissions. Include demo entry points, receipt links and a clear label on each simulation. The organizer weights ID integration at 30%, practicality at 25%, completion at 25% and innovation at 20%. [Official submission and judging rules](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)

## 8. Roadmap after the hackathon

| Phase | Product expansion | Dependency |
| --- | --- | --- |
| 2 · Payments and trading | Kite Passport purchases, real merchant invoices, exchange order reconciliation, token swaps and recurring purchases (SIP). | Reconcile each provider's receipts, caps, fees and cancellation behavior. Protected funds must stay unavailable to a recurring buy. |
| 3 · More networks and account insights | Evaluate Arc and Base wallets, supported USDC routes via CCTP and an optional bank-only assistant that explains statements. | Track balances by token and network. Keep signing authority with the owner and calculate balances using deterministic rules. |
| 4 · Credit and additional assets | Verified repayment history, explainable trust levels and loan limits. Evaluate lending, variable yield sharing and tokenized assets separately. | Establish underwriting, liquidity, privacy and jurisdiction-specific requirements before launch. Score actual repayment outcomes. Disconnecting an agent alone does not establish default. |

**V1 is ready to demo when** a judge can replace an agent during a live commitment, see the successor's exact spending limit, and trace every protected or released token back to its owner approval and settlement receipt.
