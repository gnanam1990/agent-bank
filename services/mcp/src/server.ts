import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { BankClient } from "@agent-bank/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { registerTools } from "./tools.js";

// stdout carries the MCP protocol, so this process writes diagnostics to stderr only.
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = process.env.AGENT_ENV_FILE ?? `${repoRoot}.env`;
// The shared .env also holds the relayer, observer and owner keys; this agent process takes only its own settings.
const AGENT_SETTINGS = ["BANK_URL", "AGENT_BANK_API_KEY", "AGENT_PRIVATE_KEY", "AGENT_PLAN_ID"] as const;
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const settings = Object.fromEntries(AGENT_SETTINGS.map((name) => [name, process.env[name] ?? fromFile[name]]));

const env = z
  .object({
    BANK_URL: z.string().url().default("http://localhost:8787"),
    AGENT_BANK_API_KEY: z.string().min(16, "AGENT_BANK_API_KEY is the agent key the owner issued"),
    AGENT_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "AGENT_PRIVATE_KEY must be the agent's 32-byte hex key"),
    AGENT_PLAN_ID: z
      .string()
      .regex(/^[1-9][0-9]*$/)
      .optional(),
  })
  .safeParse(settings);

if (!env.success) {
  process.stderr.write(`agent-bank MCP: ${env.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}\n`);
  process.exit(1);
}

const server = new McpServer({ name: "agent-bank", version: "0.1.0" });
registerTools(server, {
  client: new BankClient({ baseUrl: env.data.BANK_URL, apiKey: env.data.AGENT_BANK_API_KEY }),
  agent: privateKeyToAccount(env.data.AGENT_PRIVATE_KEY as `0x${string}`),
  ...(env.data.AGENT_PLAN_ID ? { defaultPlanId: BigInt(env.data.AGENT_PLAN_ID) } : {}),
});
await server.connect(new StdioServerTransport());
