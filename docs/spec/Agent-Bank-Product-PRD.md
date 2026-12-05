# Agent Bank — Product Requirements

**Product-wide scope · Updated 5 December 2026 · Proposed for development**

**Next release — Stock Allowance on Base Sepolia.** An owner gives an agent a weekly budget for one tokenized stock. The amount already spent follows the account when the owner replaces the agent. The immediate deliverable is a public testnet demo for Stocks Maxxing. The same release supplies evidence for a future Base Builder Grant application.

The [research and build plan](Agent-Bank-Research-and-Build-Plan.md) records live data checks, comparable projects, contract decisions and the daily release tests.

**One product on two chains.** An owner signs in once, links the wallets they control and appoints an agent. The same agent handle, approvals inbox and private statement work across Arc and Base. **Arc** settles USDC invoices and protects money committed to outstanding jobs. **Base** executes owner-approved spending plans with a token, payee, period and cap. Both can operate with funds already on their own chain. An optional CCTP transfer connects them when the owner wants to move USDC.

Agent Bank gives an AI agent a recognizable account and gives its owner control over the money behind it. A personal agent can buy a service, a trading agent can reserve an order budget, and a company agent can pay a supplier. In each case the owner can answer four questions before money moves. **Who requested it? Who approved it? How much is still free? What happens if I replace the agent today?**

## 1. Why build it?

A wallet can show 100 tokens while only 20 are safe to spend. Rent might already claim 70 and a purchase might be settling for 10. A second agent, a restarted workflow or the owner pressing Withdraw can all see the same 100. A spending cap on each agent does little to explain the owner's outstanding commitments across them.

Existing AgentBank documentation describes agent connections, owner approvals, limits, payment tracking and interrupted-payment recovery. These are useful baseline features. Our product bet is that owners will choose an account that protects money already promised to a job and preserves its payment history when the agent changes. We can test that bet with one account and one asset before adding lenders or more chains. [AgentBank developer guide](https://agentbank.so/for-developers)

**Intended audience.** Individuals and organizations worldwide that delegate recurring financial tasks to software. The account and permission model works across countries. The app enables specific assets, payment routes and credit products only where the chosen providers and operators can serve that owner.

## 2. Who uses it?

| User | Job to be done | What success looks like |
| --- | --- | --- |
| Personal agent and its owner | Pay subscriptions, buy a service or set up a recurring purchase while protecting household obligations. | A 25-token request shows exactly why only 20 is available. The owner can approve 20 if the merchant accepts it, or decline. |
| Trading agent and its operator | Allocate capital to an order, swap assets and manage partial fills and cancellations. | Revoking an agent during a 60-token order keeps the open amount protected. A replacement sees what filled and what it can use. |
| Organization agent and its approver | Buy compute, pay a vendor invoice or collect a receivable under a team or client budget. | A successor sees the 30 already paid on a 100 invoice. The supplier can receive the remaining 70 exactly once. |

## 3. The account and the money

| Concept | Product decision |
| --- | --- |
| Agent profile | Give each agent a permanent internal ID, unique public handle and photo. Renaming it or rotating a signing key preserves its history. External IDs, including Binance Agent ID, are optional verified links in the general product. |
| Financial account | Give each owner or organization a stable account number. Within it, each agent has an identifiable spending allocation. One agent may serve multiple owners through separate mandates. Each owner's balances, obligations and permissions stay isolated. |
| Owner and borrower | The owner controls funds and names authorized signers. A mandate identifies whom the agent represents for a particular job. A future loan names the responsible borrower and repayment source before funds are released. |
| Mandate | Bind the agent's signing identity to an owner, permitted actions, payees, assets, amount limits and expiry. The owner can narrow or revoke it. A replacement signs under fresh authority. |
| Wallet and custody | Owners fund a wallet they control or a contract allocation withdrawable under disclosed rules. Show the actual chain, token, address and signing party. Keep customer assets separate from the platform treasury. The account number helps route requests; the transfer preview always identifies the actual destination. |
| Obligation and receipt | An obligation is a promise to pay for a specific order, invoice or job. Its stable ID connects requests, approvals, reservations, payments, refunds and supporting receipts across agent changes. |

**Balance rule.** For each owner, custody location, chain and asset, the confirmed amount held equals **available + reserved + pending**. Reserved money backs an approved commitment. Pending money is still held but already in execution. Once funds leave the location, record the debit there. Track external funds in transit separately until a matching destination receipt arrives. A consolidated display must count every unit once. Only available funds can be newly committed or withdrawn.

## 4. How one request moves through Agent Bank

The owner opens an account, proves control of each linked wallet, assigns an agent a mandate and funds the chosen chain allocation. Each request names its owner, agent, purpose, amount, payee, asset, network and expiry. Someone viewing the account can distinguish **a request for money**, **permission to spend it**, and **a confirmed payment**.

### Where MCP, the API, SDKs and webhooks fit

```mermaid
flowchart TD
    Assistant[Personal assistant] --> MCP[Agent Bank MCP server]
    Bot[Trading bot] --> SDK[Python or TypeScript SDK]
    Org[Company invoice system] --> API[Agent Bank REST API]
    MCP --> API
    SDK --> API
    API --> Check[Check caller, mandate and available allocation]
    Check --> Auth{Existing approval covers this action?}
    Auth -->|No| Inbox[Owner reviews in app and confirms with wallet]
    Inbox -->|Decline or expire| Closed[Close request and record reason]
    Inbox -->|Approve or reduce| Run[Recheck authority and reserve approved amount]
    Auth -->|Yes| Run
    Run -->|Invoice payment| Arc[Arc USDC settlement]
    Run -->|Scheduled spending| Base[Base spending contract]
    Run -->|Cross-chain funding| Bridge[CCTP burn, attestation and mint]
    Arc --> Ledger[Record chain evidence in private statement]
    Base --> Ledger
    Bridge --> Ledger
    Closed --> Ledger
    Ledger --> Receipt[Owner dashboard and API status]
    Ledger --> Hook[Signed outbound webhook]
    Hook --> Consumer[Accounting app or trading bot]
```

| Interface | Caller and job | Example |
| --- | --- | --- |
| **MCP** | An assistant discovers scoped tools. The MCP server calls the bank API with that owner's delegated access. | A personal assistant reads its available budget, creates a spend request and returns the approval link. [MCP server concepts](https://modelcontextprotocol.io/docs/learn/server-concepts) |
| **REST API** | The dashboard, adapters and external systems use one authenticated interface. It checks the caller's owner, agent, mandate and requested action. | A company's billing system submits an invoice request and later fetches its status and receipts by request ID. |
| **Python / TypeScript SDKs** | Thin clients call the same API, pass scoped credentials and reuse the same idempotency key on retries. | A Python trading bot reads its Base allowance and retries a timed-out request without creating a second order. |
| **Wallet or passkey approval** | The owner reviews the chain, destination, asset, maximum total including fees and expiry. The designated wallet signs the transfer or limited permission. Notifications deep-link to this review. | The owner reduces a one-off request or signs a weekly Base allowance. A changed recipient or higher cap triggers fresh approval. |
| **Signed webhooks** | The bank pushes changes to subscribed systems after the corresponding ledger update. Consumers verify the signature and timestamp, deduplicate the event ID and fetch current status if events arrive out of order. | Accounting receives `payment.settled`. The trading bot receives `plan.skipped`. A failed delivery is retried independently of the payment. |

**Authorization and recovery.** The API enforces the same rules for all clients. At execution, the wallet or contract must enforce the signed scope. On Base, the spending permission caps the payment token per period. The designated spending contract also checks the recipient, agent authority and remaining budget. Recurring billing allows one charge per billing occurrence. Stock Allowance permits distinct requests within one weekly cap and settles each request at most once. Revocation blocks new app requests immediately. Show an on-chain revocation as pending until its receipt confirms. Existing funded obligations stay with the owner and retain their original receipts. [Spend Permissions](https://github.com/coinbase/spend-permissions)

### Worked flow — Pay a Base supplier from an Arc account

The owner has **100 USDC on Arc**, including **70 reserved for a bill**, and **0 USDC on Base**. An organization agent requests a **20 USDC Base payment**. The numbers below assume fees are covered separately. The real approval must show fees and the net amount the vendor will receive.

```mermaid
sequenceDiagram
    participant A as Agent
    participant B as Agent Bank
    participant O as Owner wallet
    participant R as Arc
    participant C as Circle CCTP
    participant S as Base
    participant E as Accounting app
    A->>B: Request 20 USDC for Base supplier
    B->>O: Show 30 free on Arc and 0 on Base and propose funding
    O->>R: Confirm transfer from available Arc funds
    R-->>B: Source burn confirmed
    B->>B: Record 20 in transit and keep 70 reserved
    C-->>S: Attested transfer submitted for mint
    S-->>B: Verify destination receipt for 20 USDC
    B->>B: Close transfer and recheck supplier payment authority
    alt Payment already authorized and valid
        B->>S: Submit authorized supplier payment
    else Payment approval needed
        B->>O: Request approval for supplier and amount
        O->>S: Confirm supplier payment
    end
    S-->>B: Supplier payment confirmed
    B-->>A: Return funding and payment receipts
    B-->>E: Deliver signed payment.settled event
```

After the burn, Arc shows **80 held** (70 reserved, 10 available) and **20 in transit**. After the mint, the transfer is complete and Base holds 20. After the authorized payment, Base holds 0 and the supplier has received 20. The statement groups the source burn, destination mint and supplier payment under the same request. If payment permission expires in transit, the owner still controls the destination funds and the supplier request waits for a new approval. If Base already holds sufficient free USDC, the app skips the bridge entirely. [Circle CCTP route support](https://developers.circle.com/cctp/concepts/supported-chains-and-domains)

## 5. Product capabilities and delivery order

### Stock Allowance — Stocks Maxxing deadline release

**Target.** Enter the **Agentic Stock Finance** track by **12 December 2026 at 23:59 UTC (13 December at 05:29 IST)**. Ship one web app, one supported stock reference and one Base Sepolia spending flow. The owner can start with test funds on Base. Arc funding, CCTP, additional stocks, lending and production trading remain later releases. The competition accepts testnet projects. Its rules exclude products that enable trading for US users. [Stocks Maxxing event and deadline](https://www.base.org/stocksmaxxing) · [Official rules](https://www.base.org/stocksmaxxing/rules)

| Surface | What the judge can verify in the release |
| --- | --- |
| **Live stock research** | The agent reads an actual Base-listed stock from the official Tokenized Stocks API. Display the symbol, mainnet token address, reference value, source update time and current multiplier. Label the value as a reference price. Show the reason for skipping when the price or timestamp is missing, the feed is paused, or its age exceeds the plan's displayed freshness limit. A cached observation retains its original timestamp. [Base stock integration guide](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks) |
| **Live Base Sepolia actions** | The owner signs a plan identifying the stock reference, test payment token, weekly cap, period start, expiry and permitted demo recipient. The spending contract records consumption against owner + plan + period, checks the current agent and atomically settles a test-token debit once per request ID. The app links confirmed debits and mandate changes to explorer receipts. |
| **Simulated stock purchase** | The app calculates an illustrative fill from the reference value and records it as a paper position. Display **Simulated stock purchase** on the order review, position and receipt. Only test payment tokens move. The product offers no production order route or stock ownership. The mainnet asset address serves as a read-only identifier. |

**Three-minute judge walkthrough**

1. **Open the plan.** Select one stock. Show its reference data and timestamp. Approve **20 test USDC per week** for Agent A. Show the reset time and the designated demo recipient.
2. **Use 12.** Agent A requests 12 against a valid reference. Show the paper fill and a separate Base Sepolia receipt for 12 test USDC. Refresh the page. The plan still shows **12 spent, 8 remaining**. Replaying the request returns the original receipt.
3. **Change the agent.** The owner revokes A and appoints B on the same plan. After confirmation A cannot initiate a new spend. B requests 10. Show **“10 requested · 8 available”**, the original 12-unit receipt and zero additional debit. B can submit a fresh request for 8. If accepted, the period closes with 20 spent and 0 remaining.
4. **Show a skipped run.** On a funded plan with unused allowance, replay an explicitly labelled stale-data fixture. Show the timestamp, skip reason and unchanged allowance. During a live feed outage or market closure, retain the same freshness check. Record the successful walkthrough during a fresh-data window.

**Release acceptance.** Two concurrent requests against the final 8 can settle at most 8 combined. Reassigning the agent or reopening the dashboard preserves the weekly total. A revoked signer, expired plan, wrong asset or changed recipient cannot create a debit. A skipped run has an application decision record. A confirmed test-token movement has a chain receipt. The public demo and video identify which one the judge is viewing.

| Proposed build window (IST) | Exit evidence |
| --- | --- |
| **Dec 5–7** | Read one supported asset and its reference feed. Deploy the allowance contract on Base Sepolia. Link a confirmed owner approval and 12-unit debit from the app. |
| **Dec 8–10** | Ship handover, over-budget rejection, stale-data skip and retry handling. Integrate the project's Base Builder Code on supported app-originated transactions and verify attribution on a sample transaction. |
| **Dec 11–12** | Freeze a demo release, rehearse from a fresh owner account and record the walkthrough. Aim to submit on Dec 12 IST with time to resolve a broken link or form error. |

**Submission package.** Prepare the public demo URL, commit or release tag, Base Sepolia contract address, representative receipts and a short description of what the team built during the quest. The team representative posts the Loom demo on X, tags **@buildonbase**, and submits the official form with the post URL and selected track. Save the form confirmation. These are planned deliverables. [Official submission instructions](https://www.base.org/stocksmaxxing)

### Reuse the same release for the Base Builder Grant

As checked **5 December 2026**, the grant form says Round 2 is closed and directs builders to X for the Round 3 announcement. The program lists awards up to **$5,000**, includes agents and tokenized equities, and identifies Builder Codes as the first eligibility step. Prepare the evidence now and recheck the form and terms when applications reopen. [Base Builder Grant](https://docs.base.org/get-started/builders) · [Current application form](https://forms.gle/urqjBJYJjR6Vqqre6)

| Reuse from Stocks Maxxing | What to put in the grant application |
| --- | --- |
| Same repo, release tag, public demo and Loom | Link the shipped release. Show in one minute how a replacement agent inherits only the unused allowance. |
| Builder Code, deployment and explorer receipts | Link a decoded, attributed transaction and the contract. Report testnet activity separately from any verified production usage. Count a retried request once. |
| Decisions, receipts and pilot feedback | Report the observation window, distinct external pilot owners, funded plans used, successful handovers and policy blocks. Identify team demos separately. Include one owner observation with permission. |
| Product backlog and cost estimate | Propose the **next** milestone: a multi-owner pilot with multiple eligible stock references, reliable feed monitoring and signed decision webhooks. State expected cost and measurable outcomes. Disclose any quest prize or other funding and budget each deliverable once. |

### Overall product roadmap

| Release | What owners and agents can do | Evidence required to advance |
| --- | --- | --- |
| **1 · Account, Arc settlement and Base spending plans** | One login, linked wallets, approvals inbox, private statement and scoped REST API. On Arc Testnet, reserve funds, pay invoice installments, withdraw available funds and replace an agent. On Base Sepolia, approve a capped recurring plan, execute a supported test payment and revoke the plan. Expose the workflows through MCP, SDKs and signed webhooks. | An owner completes both chain demos from one account. Retrying a request or scheduled run produces one debit. An accounting client can verify the settlement notification. Merchant delivery, exchange orders and swap fixtures are labelled simulations. |
| **1b · Connected testnet pilot** | Fund a Base obligation from available Arc test USDC through a supported CCTP route. Show the transfer, any time in transit and the destination payment in one statement. | Replaying the bridge event credits Base once. If the payment mandate expires mid-transfer the funds arrive safely and the payment waits for approval. |
| **2 · Payments, purchases and teams** | Send and receive a supported stablecoin, pay a merchant or paid API, collect an invoice, match advances and refunds, and export statements. Organization owners assign requester, approver and read-only finance roles. | Reconcile one real provider end to end, including a timeout and refund. A team member cannot approve their own request where the owner requires separation of duties. |
| **3 · Trading and expanded routes** | Connect an execution venue, obtain a swap quote, place a capped order, run scheduled recurring buys (SIP) and add supported assets and routes. Show total cost, minimum received, expiry and settlement status. | A partial fill, stale quote, cancelled schedule and interrupted cross-chain transfer all reconcile. A scheduled buy with insufficient free funds skips and notifies the owner. |
| **4 · Trust history and account assistant** | Publish evidence-backed operational trust levels, support corrections and give owners a bank-only assistant for statement questions, approval summaries and drafts. | Every grade explains its evidence and policy version. The assistant can trace each amount to authorized records and explain when information is missing. |
| **5 · Credit and earnings pilot** | Eligible owners can opt in as lenders or accept a secured borrowing offer. Service principal, interest, late payments, defaults and recoveries. Distribute realized earnings under disclosed terms. | First demonstrate servicing with test funds. Real-money rollout depends on an identified operator, jurisdiction review, audited controls, lender liquidity, loss allocation and validated underwriting. |
| **Later · Production tokenized assets** | Extend the Stock Allowance research and paper-position experience to eligible holding, transfers or collateral where supported. | Verify issuer rights, investor eligibility, venue access, pricing, redemption and liquidation support separately for each use and market. |

### Payments, swaps and scheduled buys

- **Transfers and purchases.** Preview payer, payee, network, amount, fees and authorization. Match payment and fulfillment separately. If payment succeeded and delivery failed, show the open dispute. A refund returns to the originating payer and links to the original receipt.
- **Trading.** Count a fill once. With 100 initially free, a 60 order leaves 40 free. If 15 settles and the venue confirms cancellation of the other 45, free funds become 85, assuming zero fees. A cancel request alone releases zero.
- **Recurring buys.** The owner chooses asset pair, frequency, per-run maximum, expiry and fee/slippage ceiling. Each occurrence gets one execution ID. Pausing the plan stops future occurrences. An in-flight order stays visible until the venue confirms its outcome.

## 6. Public reputation and private records

| Audience | Information shown |
| --- | --- |
| Public profile | Unique handle, photo, operational trust level, aggregate repayment summary and last update. New accounts show **New** and **No loan history**. |
| Owner or authorized finance member | Balances, statements, payees, assets, approvals, receipts, mandates and outstanding commitments, filtered by role and account. |
| Agent | Its own mandate, spendable allocation and assigned job records. A handover reveals only the work assigned to the successor. |
| Future lender | A time-limited report shared with borrower consent, covering comparable obligations, payment sources, exposure and evidence gaps. |

Keep private descriptions and invoice details off public chains. Keep wallet links off public profiles by default. Explain that public chain activity can still be correlated, particularly when the owner publishes an identity link. Separate demonstration history from production records.

**Operational trust** measures verified job delivery and compliance with the owner's instructions. Proposed pilot weights are 70% delivery success and 30% mandate compliance, measured over 180 days. Start at **New**. Require at least five observations in each category across two independent counterparties before grading. Proposed **Established** status requires an index of at least 90, ten qualifying jobs, three independent clients and no unresolved material incident. Show the evidence count and provide an appeal path. Transactions to oneself, trading volume, bridge hops and profile endorsements earn zero points.

**Credit history** starts with the credit pilot. Attribute each matured obligation to its borrower. Show on-time, late, outstanding, defaulted and guarantee-covered outcomes, together with the payer and resulting lender recovery in the private report. A revocation changes authority immediately. A missed contractual due payment changes credit status even if the agent has disconnected.

## 7. Future lending and earnings

1. **Offer.** Before acceptance, show lender, borrower, asset, principal, interest and fees, total due, due dates, collateral or guarantee, and what happens on default. The owner explicitly accepts the terms.
2. **Limit.** Cap the facility at the lowest of the owner's mandate, lender-approved security, underwritten cash flow and demonstrated capacity on comparable loans. Subtract outstanding principal and pending draws. Disbursement also requires available lender liquidity. A new borrower can seek a separately approved secured facility.
3. **Repayment.** Match settled receipts to principal, interest and fees. Keep partial payments, UTC due times, payment source and remaining balance. A guarantor covering a loss is recorded as recovery from the guarantor. It cannot improve the borrower's on-time repayment history.
4. **Late payments.** A proposed test policy assigns settled borrower principal a timeliness factor of 1.00 on time, 0.80 at 1–7 days late, 0.50 at 8–30 and 0.20 after 30. Keep unpaid amounts explicit and freeze new draws while overdue. Publish a numerical credit assessment only after backtesting on comparable matured loans. Owners can inspect reasons and request a correction.
5. **Income.** Separate idle funds from assets explicitly committed to a lending or yield product. Show actual underlying income, fees, reserve contribution and the owner's or lender's realized share. For example, if a loan returns 40 principal and 2 interest, only the 2 can be split as interest income. Each product must define who bears losses, withdrawal delays and any liquidity shortfall.

## 8. Integrations and bank-only AI

| Integration | Proposed role and boundary |
| --- | --- |
| Binance Agent ID | Optional identity and access-control integration. The event edition checks the holder and the owner-specific mandate on BNB Chain. Core accounts use the internal ID across providers. [Event edition PRD](Agent-Bank-PRD.md) |
| Arc and Circle Wallets | Arc hosts USDC invoice settlement, reservations and handover. Evaluate Circle user-controlled wallets for owner-signed deposits and withdrawals. This signing model requires an active user session. [Circle Wallets](https://developers.circle.com/wallets/user-controlled) |
| Base spending plans | Base hosts recurring spend permissions and the plan execution contract. Build the scheduler and period-level duplicate protection into the product. Use a supported test asset and publish the explorer receipt for each demo payment. [Base scheduled charges](https://docs.base.org/build-on-base/accept-payments/charge-on-a-schedule) |
| Circle CCTP | Use the supported native-USDC route for the connected pilot. Verify the domains, token, amount, destination wallet and unique transfer reference before crediting a receipt. [Circle supported chains and domains](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) |
| Kite Passport | Candidate purchase integration. A funded Passport wallet and owner-approved session can support capped x402 purchases. Record its actual funding source, per-payment cap, expiry and receipt. Reconcile transfers into Passport separately from merchant payments. [Kite payment documentation](https://docs.gokite.ai/passport/payments) |
| Bank-only assistant | Start with read-only questions such as “Why can my agent spend only 20?” Retrieve authorized ledger entries, show their timestamps and link receipts. The assistant may draft a request. The rules engine computes balances and limits, and the authorized signer approves asset movements. Evaluate private hosting or domain-specific training against correctness, confidentiality, latency and cost before choosing a model. |
| Agent-to-agent coordination | Later, use A2A for obtaining quotes, assigning supplier jobs and tracking delivery. Route any resulting payment request through the same bank API and approval rules. [A2A overview](https://a2a-protocol.org/latest/topics/what-is-a2a/) |

**Grant milestones.** Use one product and repository. The Circle/Arc proposal covers USDC invoice settlement, protected reservations and agent handover. The Base proposal covers recurring permissions, duplicate-run protection and attributable plan activity. Identify shared work and any existing funding in both proposals. Budget each deliverable once. [Circle Developer Grants](https://www.circle.com/grant) · [Base builder program](https://docs.base.org/get-started/builders)

## 9. Owner experience and operating requirements

**Home** leads with available funds and **Why this amount?**. **Agents** shows photos, assignments and active permissions. **Approvals** shows consequences before signing. **Activity** groups events by order or invoice so retries do not resemble new purchases. **Handover** previews the work and money that will remain committed. Keep these screens usable on mobile and show the asset and network wherever an owner approves money movement.

- Apply reservation and limit checks atomically. Two agents racing for the last 20 can reserve at most 20 between them. Use exact asset units and take fees into account before execution.
- Record confirmed movements and reversals in an auditable ledger. Deduplicate provider callbacks. After a crash, query the existing payment before retrying. Surface unknown outcomes with their last confirmed state and a recovery action.
- Support owner recovery and signing-key rotation with fresh ownership proof. Retire old authority, keep its effective dates, and preserve existing obligations and receipts. Keep secrets out of prompts, public profiles and application logs.
- Limit staff to scoped support access. Record changes to disputes, permissions and scoring decisions. An owner can export their own statement and see when a shared lender report expires.

## 10. Acceptance and validation

| Product test | Passing result |
| --- | --- |
| Open without a Binance identity | An owner can open the general account, verify a supported wallet, appoint an agent and complete a scoped request. The Binance edition has its own holder requirement. |
| Owner funding and exit | The owner can fund, reduce or reject a request and withdraw eligible funds to a confirmed destination. Every settled balance change has one receipt. |
| Replace an agent mid-job | Old authority fails. The successor has a fresh mandate and sees the outstanding obligation. Available funds stay correct across refreshes and retries. |
| Multiple owners or departments | One agent serving two principals cannot see or spend the other principal's budget, inherit its credit or mix its invoice payments. |
| Delayed payment, refund or bridge | Each retry reconciles to the same operation. Pending money is never available at both ends. A merchant refund alone cannot close a loan. |
| Same request through MCP and SDK | For the same owner and idempotency key, identical submissions return one request ID. A different amount with that key returns a conflict. A second client cannot exceed the owner's mandate. |
| Base recurring run and revocation | Two workers handling the same weekly occurrence create one payment. After confirmed revocation, a new run cannot spend via that permission. |
| Missing or duplicate webhook | After a subscriber outage, redelivery references the same event and receipt. The subscriber can recover current status from the API. The invoice closes once. |
| Cross-chain authority | Funding can complete while a spend mandate is revoked. The owner sees the credited Base balance, an unpaid invoice and the Arc reserve intact. |
| Reputation and privacy | A new agent has no invented score. Duplicate events cannot improve trust. A visitor cannot read private statements or invoice descriptions through the application. |
| Verify demand | Observe personal, trading and organization operators completing the three scenarios. Measure unaided task completion, time to explain available funds, repeated use, and the share of payments needing manual reconciliation. Establish baselines before setting growth targets. |

**Milestone sequence.** First, deliver the Base Stock Allowance walkthrough and retain the evidence for the grant. Then bring the Arc invoice handover and Base spending plans into the same dashboard, with each request traceable from the MCP tool or SDK through the API to its receipt and webhook. The connected pilot proves that funding a second chain preserves the owner's original commitments and requires valid authority for the final spend.
