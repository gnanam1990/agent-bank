import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The dashboard only needs the SDK's zod contract (types.ts). The SDK index also re-exports webhook
// verification, which imports node:crypto, so the browser bundle resolves the package to the contract module.
const sdkContract = fileURLToPath(new URL("../../packages/sdk/src/types.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@agent-bank/sdk": sdkContract } },
  server: { port: 5173, strictPort: true },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts"],
      reporter: ["text", "text-summary"],
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
    },
  },
});
