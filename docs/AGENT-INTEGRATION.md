# Connect an agent to Agent Bank

[Product overview](../README.md) · [Run the bank](OPERATIONS.md#bank-and-judge-walkthrough) · [Coding agent guide](../AGENTS.md)

Use this guide for a running bank on Base Sepolia. The [public replay](https://gnanam1990.github.io/agent-bank/) is a static demonstration. Its historical plan ID does not grant access to any bank.

## Start with a read

1. Run `npm ci` in the repository root. Start the bank with `npm start -w @agent-bank/bank` or use your own configured bank.
2. Check the server. For the local default, run `curl -fsS http://localhost:8787/health`. Expect `ok`, chain ID 84532 and the configured plans contract. Health does not guarantee the indexer has caught up.
3. The owner registers the agent’s signer and assigns a plan in the owner dashboard. Use the API key issued for that agent. Keep its signing key local. Never provide the owner, relayer or observation signer key to the agent.
4. Read the plan before requesting a spend. Check the active signer, version, revocation flag, remaining limit, fixed payee and period end. The plan allowance and the wallet balance are separate.

## MCP over standard input and output

Set `AGENT_ENV_FILE` to an absolute path outside the repository containing the following settings. The process also accepts them directly from the environment. It otherwise reads the root .env. Use an isolated agent file when possible.

| Setting | Meaning |
| --- | --- |
| `BANK_URL` | Bank HTTP origin, default `http://localhost:8787` |
| `AGENT_BANK_API_KEY` | Owner-issued API key for this agent |
| `AGENT_PRIVATE_KEY` | Agent’s own 32-byte hex signer with 0x prefix. Required at MCP startup, including for reads. |
| `AGENT_PLAN_ID` | Optional positive decimal plan ID used when the caller omits it |

Configure the MCP host to run from the repository root. Use `node` with arguments `--import`, `tsx`, `services/mcp/src/server.ts`. Direct invocation keeps npm banners out of the protocol stream. For a client supporting command, args and cwd, replace the two example paths below.

```json
{
  "mcpServers": {
    "agent-bank": {
      "command": "node",
      "args": ["--import", "tsx", "services/mcp/src/server.ts"],
      "cwd": "/absolute/path/to/agent-bank",
      "env": { "AGENT_ENV_FILE": "/absolute/private/path/agent.env" }
    }
  }
}
```

| Tool | Example arguments | Effect |
| --- | --- | --- |
| `budget_lookup` | `{"planId":"2"}` | Reads the plan, remaining allowance, signer and reset time |
| `receipt_lookup` | `{"planId":"2"}` | Lists receipts for a visible plan |
| `receipt_lookup` | `{"requestId":"<request.id>"}` | Checks the bank request by its returned **id** |
| `spend_request` | `{"planId":"2","amountUsdc":"8","idempotencyKey":"order-20261209-01"}` | Signs locally and may move test USDC. Use only for an authorized request on your own plan. |

These are example inputs. Substitute your plan ID. For each new intent, generate a unique key and save it before calling the tool. MCP takes decimal strings with up to six fractional digits. The SDK takes integer base units, so 8 test USDC is `8_000_000n`.

## TypeScript and HTTP

The TypeScript SDK is a private npm workspace in this repository. The following read needs a scoped API key and plan ID, with no signing key. Run from the repository root after exporting the variables.

```sh
node --import tsx --input-type=module <<'JS'
import { BankClient } from "@agent-bank/sdk";
const { BANK_URL, AGENT_BANK_API_KEY, AGENT_PLAN_ID } = process.env;
if (!AGENT_BANK_API_KEY || !AGENT_PLAN_ID) throw Error("Set the agent API key and plan ID");
const bank = new BankClient({
  baseUrl: BANK_URL ?? "http://localhost:8787",
  apiKey: AGENT_BANK_API_KEY
});
const plan = await bank.getPlan(BigInt(AGENT_PLAN_ID));
console.log({ remainingBaseUnits: plan.remaining, version: plan.version, revoked: plan.revoked });
JS
```

Authenticated HTTP calls use `Authorization: Bearer <token>`. The [client](../packages/sdk/src/client.ts) handles wire encoding and local EIP-712 signing. See the [API routes](../services/bank/src/api.ts), [response schemas](../packages/sdk/src/types.ts) and [MCP handlers](../services/mcp/src/tools.ts) for exact contracts.

| Scope | Method and path | SDK method |
| --- | --- | --- |
| Public | `GET /v1/public/agents/:handle` | `getPublicAgent` |
| Owner or assigned agent, including former assignees | `GET /v1/plans/:id` | `getPlan` |
| Same plan visibility | `GET /v1/plans/:id/receipts` | `listPlanReceipts` |
| Owner or requesting agent | `GET /v1/requests/:id` | `getRequest` |
| Agent only | `POST /v1/requests` | `requestSpend` |
| Owner only | `GET /v1/statement` | `getStatement` |
| Owner only | `POST /v1/plans/:id/handover` | `prepareHandover` prepares calldata. The owner still signs the wallet transaction. |

## Handle results and retries

- **confirmed** — Check the receipt, amount, signer and explorer link. Exclude superseded receipts and check confirmation before counting a spend.
- **received, submitted, pending_reconciliation** — Keep the bank request’s `id` and query it again. The on-chain `requestId` is a different field.
- **refused, skipped, reverted** — Report the reason. Do not count a successful debit. A fresh attempt after terms or market data change is a new intent.
- **Timeout or unknown outcome** — Look up the existing request first. If retrying, reuse the exact idempotency key and original intent. A different key can authorize another debit. If the API returns a conflict, reconcile the original request before proceeding.

For a key-free check of the public story, run `npm run verify:replay`. This verifier performs historical reads and simulations only.
