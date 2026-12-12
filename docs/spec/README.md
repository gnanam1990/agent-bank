# Agent Bank build pack

**5 December 2026 · Product and engineering specification**

These planning documents describe a proposed multi-chain account. See the [current release](../../README.md) and [verified receipts](../REPLAY.md) for the working Base Sepolia implementation. The first release proves a specific promise on Base Sepolia: changing the assigned agent preserves the owner’s remaining weekly allowance. Fund a 20-unit plan, spend 12, replace the agent and demonstrate that the remaining limit is 8.

| Read | Use it for |
| --- | --- |
| [Overall PRD](Agent-Bank-Product-PRD.md) | Users, account lifecycle, scope, interface flowcharts, grant milestones and the larger roadmap. |
| [Technical Design Document](Technical-Design.md) | Component boundaries, wallet permissions, contracts, data ownership, API behavior, recovery and cross-chain settlement. |
| [Test-driven build plan](Test-Driven-Build-Plan.md) | Red–green implementation slices, acceptance fixtures, numerical expectations and release evidence. |
| [Research and build schedule](Agent-Bank-Research-and-Build-Plan.md) | Verified read-only probes, competing products, technical choices and day-by-day sequencing. |
| [Hackathon and grant handoff](HACKATHON.md) | Repository-ready event context, judge walkthrough, submission materials and funding evidence. |
| [Optional Binance edition](Agent-Bank-PRD.md) | Earlier Agent ID hackathon scope, applicable to a separate BNB Chain deployment decision. |

Arc, CCTP and the Binance edition are outside this release. Treat schedules, acceptance targets and submission steps as plans. Check the implementation and linked evidence for completed work.
