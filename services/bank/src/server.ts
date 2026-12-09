import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { buildBank, stderrLogger } from "./bank.js";
import { loadConfig, readDeploymentRecord } from "./config.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = process.env.BANK_ENV_FILE ?? `${repoRoot}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const loaded = loadConfig(process.env, readDeploymentRecord(`${repoRoot}contracts/deployments/base-sepolia.json`));
// npm runs this from services/bank, so a relative DASHBOARD_DIR (apps/web/dist) is taken from the repository root.
const config = loaded.dashboardDir === undefined ? loaded : { ...loaded, dashboardDir: resolve(repoRoot, loaded.dashboardDir) };
const bank = buildBank(config, { allowInsecureWebhooks: process.env.ALLOW_INSECURE_WEBHOOKS === "1" });
bank.startLoops();

const server = serve({ fetch: bank.app.fetch, port: config.port }, (info) => {
  stderrLogger(`listening on http://localhost:${info.port} for plans ${config.plansAddress} on chain ${config.chainId}`);
  if (config.dashboardDir) stderrLogger(`serving the dashboard from ${config.dashboardDir} at ${config.publicUrl}`);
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
