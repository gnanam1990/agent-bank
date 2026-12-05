import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { buildBank, stderrLogger } from "./bank.js";
import { loadConfig, readDeploymentRecord } from "./config.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = process.env.BANK_ENV_FILE ?? `${repoRoot}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig(process.env, readDeploymentRecord(`${repoRoot}contracts/deployments/base-sepolia.json`));
const bank = buildBank(config, { allowInsecureWebhooks: process.env.ALLOW_INSECURE_WEBHOOKS === "1" });
bank.startLoops();

const server = serve({ fetch: bank.app.fetch, port: config.port }, (info) => {
  stderrLogger(`listening on http://localhost:${info.port} for plans ${config.plansAddress} on chain ${config.chainId}`);
  if (!config.relayerKey) stderrLogger("RELAYER_PRIVATE_KEY is not set: spend requests will be refused at broadcast");
  if (!config.observationSignerKey) stderrLogger("OBSERVATION_SIGNER_PRIVATE_KEY is not set: every request will be skipped");
  if (config.marketAlwaysOpen) stderrLogger("MARKET_SESSION_ALWAYS_OPEN is on: rehearsal only; observations are marked");
});

let closing = false;
const shutdown = (): void => {
  if (closing) return;
  closing = true;
  server.close();
  void bank.stop().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
