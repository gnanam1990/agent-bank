# Agent Bank — Test-driven build and acceptance plan

**Status: specified, awaiting implementation.** Use this file to write failing tests, build the smallest passing slice, refactor and retain evidence. The [technical design](Technical-Design.md) defines boundaries. The [PRD](Agent-Bank-Product-PRD.md) defines the user outcome.

## Fixtures and layers

- Use independent owner O and owner P, two agent signers A and B, a fixed demo payee and a separate market-observation signer. Give O a 20 test-USDC weekly plan, a fixed UTC anchor and enough test tokens and gas. Give P a different plan. Advance an injected clock or local chain time for expiry and rollover tests.
- Keep a valid signed observation, paused observation, stale observation, missing feed mapping and clearly labelled playback fixture. Record source chain, feed round, timestamp, multiplier and decimal scales. Only the live-data path can produce an observation accepted for a live demo debit.
- Use deterministic unit tests for amounts and decisions, contract tests for state and transfer invariants, API/database integration tests for replay and recovery, and browser tests for owner-visible outcomes. A public RPC probe is an integration check. CI should also run against pinned local fixtures.

## Build slices

| Slice | First failing test to write | Smallest passing implementation | Exit evidence |
| --- | --- | --- | --- |
| 1 · Wallet and permission | A one-unit approved test spend succeeds and the same spender cannot draw after revocation. | Wire one supported owner wallet, test token, manager and executor on the local test network, then reproduce on Sepolia. | Confirmed approval, debit and revocation receipts. Record a denied post-revocation attempt. |
| 2 · Owner plan and replacement | B cannot draw ten after A used twelve from a twenty-unit plan. | Stable plan identifier, budget by period, authorized signer version and owner-only handover. | Contract tests B01–B07 and the judge walkthrough below. |
| 3 · Data and receipt integrity | A stale observation with a fresh HTTP response produces a skip and no debit. | Read a single mapped stock, sign the observation, enforce validity and render its provenance. | Tests D01–D04 plus fresh and skipped demo recordings. |
| 4 · Interfaces and recovery | An SDK retry after an MCP timeout creates one request and one settled debit. | Central API, durable request IDs, receipt indexing and notification outbox. | Tests I01–I06. Run the exact same checks for each enabled interface. |
| 5 · Arc and CCTP | An invoice advance survives handover and a destination retry cannot credit twice. | Arc allocation and invoice settlement first, then one supported transfer between testnets. | Tests A01–A05 and separate source/destination receipts. |

## Acceptance matrix

Each expected result is an assertion to implement. “Contract” includes inspecting state and recipient balance before and after. “Browser” includes a fresh reload and the readable reason shown to the owner.

| ID | Layer | Given / action | Expected result |
| --- | --- | --- | --- |
| B01 | Contract + browser | A has 20. Submit a valid 12. | Payee gains 12 test units, period spend is 12, 8 remains and exactly one paper fill appears after confirmation. |
| B02 | Contract + browser | Owner replaces A with B after B01. B requests 10. | Fresh authority takes effect only after confirmation, the 10 is refused and 8 remains. Original receipt still identifies A. |
| B03 | Contract | Submit a queued request signed under A's prior version after rotation. | No debit. B can submit a separately authorized request for 8, which leaves zero. |
| B04 | Contract + API | Identical request submitted twice, including via a second adapter. | One debit and one receipt. A repeated key with a different amount is rejected as a conflict. |
| B05 | Contract | Two different requests compete for the final 8, each requesting 8. | Exactly one settles. Combined period consumption never exceeds 20. |
| B06 | Unit + contract | Try a request one second before the anchor, at rollover and at expiry. Resubmit unspent authority from the previous period. | Before-start and expired requests fail. New-period requests use the fresh allowance. Old-period requests cannot be carried over silently. |
| B07 | Contract | Supply a different owner, agent, payee, stock, token, network, deployment or expired observation. | Validation fails before funds move. Neither another owner's plan nor the original plan loses funds. |
| B08 | Contract | Insufficient token balance or failed forwarding to the recipient. | Whole transaction reverts. Spend counter, request-consumed marker and recipient balance stay consistent. |
| D01 | Unit + integration | Valid mapped token with positive reference, permitted session and fresh source timestamp. | Decision can proceed. UI shows source and observation times, reference price, unit scale and original multiplier. |
| D02 | Unit + browser | Missing, stale, paused, future-dated or closed-session input with a recent cache timestamp. | Visible skip reason, zero allowance change and no confirmed debit receipt. |
| D03 | Contract + browser | Reuse a playback fixture, altered signed observation or observation for another plan. | No live debit. Playback remains labelled and the source timestamp survives refresh. |
| D04 | Unit | Reference NAV already incorporates a multiplier of 2. Enter a 12-unit payment at 4 per token. | Paper quantity is 3 before display rounding. No extra multiplier is applied. Custody balance contains zero stock tokens. |
| I01 | API | Owner P requests O's statement. A public visitor opens O's agent page. | P cannot read O's statement. Profile shows only public fields, New and No loan history for a new account. |
| I02 | API + indexer | Client times out after broadcast and retries, then indexer sees overlapping block ranges. | One canonical movement and one paper fill. Pending view links to the original attempt. |
| I03 | Integration | Reorg a previously indexed block in a local fixture. | Orphaned evidence is superseded. Projection and notification stream reconcile to canonical state with an auditable correction. |
| I04 | Integration | Deliver the same signed webhook twice, reorder two events, interrupt the subscriber, then reconnect. | Consumer deduplicates by event ID and recovers via authenticated status lookup. Retry sends no funds. Invalid signatures are rejected. |
| I05 | Contract + browser | Owner rejects a wallet prompt or broadcasts revocation which has not yet confirmed. | Cancellation preserves the last confirmed state. Revocation appears pending until chain confirmation. |
| I06 | Testnet | Submit a supported app-originated test transaction with the project's Builder Code. | Decode the actual calldata and match the registered code. Keep the testnet receipt and chain ID with grant evidence. |
| A01 | Arc contract | A pays 30 of a 100 invoice, owner hands it to B, B requests 100 then 70. | First request denied, second settles once, total paid is 100, duplicate receipt does not reopen or debit the invoice. |
| A02 | Arc contract | With 100 held, 70 reserved and 10 held-pending, request withdrawal of 21 then 20. | First fails. Second succeeds. Reserved and pending commitments remain protected. |
| A03 | Integration | Separate fixture starts with 100 on Arc, 70 reserved, 0 on Base. Bridge 20 with fees covered separately. | After burn: 80 held on Arc, 20 in transit. After mint: 80 held on Arc, 20 on Base, zero in transit. Mint replay credits zero extra. |
| A04 | Integration | Delay attestation or revoke the Base mandate after burn but before destination mint. | Funds stay in transit until a verified mint. Destination credits O. Merchant payment waits for a valid authorization. |
| A05 | Unit + indexer | Ingest an Arc movement visible in native and ERC-20 representations, including fee and a nonzero sub-token remainder. | Exact native units retained, fee separate, one movement recorded and no second deposit. |

## Release decision

**Stock Allowance demo gate.** B01–B08, D01–D04 and the applicable interface and indexing tests must pass. Demonstrate from a clean wallet setup, connect the resulting testnet receipts to the dashboard, repeat the handover and verify that the remaining balance survives reload. Use I06 for the grant evidence pack. A webhook or SDK awaiting its pilot release is listed as pending in the demo notes. Arc tests gate the subsequent Arc/CCTP release.

**Evidence to record during development.** For each case keep its ID, failing assertion and reason, minimal implementation commit, passing result, environment and any fixture provenance. Save receipt links for public testnet evidence. Aim for at least 80% coverage of implemented code and exercise every authorization, amount and replay invariant explicitly. After refactoring, rerun the focused test and its integration suite. Simulated inputs and internal demo wallets are identified separately from external pilots.

**Later release tests.** Before merchant checkout, prove that a refund goes to the original payer and leaves any unrelated loan open. Before real trading, test partial fills and release only the venue-confirmed cancelled amount. Before a credit pilot, compare on-time borrower repayment, late partial repayment and guarantee coverage under the same principal and due date. Before publishing trust levels, verify a replayed job cannot improve the grade.
