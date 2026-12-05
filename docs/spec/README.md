# Agent Bank build pack

**5 December 2026 · Product and engineering specification**

Agent Bank gives an owner one account for personal, trading and organization agents across Arc and Base. The first release proves a specific promise on Base Sepolia: changing the assigned agent preserves the owner’s remaining weekly allowance. Fund a 20-unit plan, spend 12, replace the agent and demonstrate that the remaining limit is 8.

| Read | Use it for |
| --- | --- |
| [Overall PRD](Agent-Bank-Product-PRD.md) | Users, account lifecycle, scope, interface flowcharts, grant milestones and the larger roadmap. |
| [Technical Design Document](Technical-Design.md) | Component boundaries, wallet permissions, contracts, data ownership, API behavior, recovery and cross-chain settlement. |
| [Test-driven build plan](Test-Driven-Build-Plan.md) | Red–green implementation slices, acceptance fixtures, numerical expectations and release evidence. |
| [Research and build schedule](Agent-Bank-Research-and-Build-Plan.md) | Verified read-only probes, competing products, technical choices and day-by-day sequencing. |
| [Hackathon and grant handoff](HACKATHON.md) | Repository-ready event context, judge walkthrough, submission materials and funding evidence. |
| [Optional Binance edition](Agent-Bank-PRD.md) | Earlier Agent ID hackathon scope, applicable to a separate BNB Chain deployment decision. |

The overall PRD controls product sequencing. Base Stock Allowance comes first. Arc invoice settlement and CCTP funding follow. The technical design proposes an implementation stack and demo trust model. The test plan defines intended results. Implementation, signed testnet runs, deployment and application submission are future work.
