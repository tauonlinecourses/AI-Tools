/**
 * Live smoke run against the real OpenAI API (costs a few cents, not part of
 * `pnpm test`):
 *   pnpm --filter @workspace/ai-client smoke
 * Reads OPENAI_API_KEY from the environment, else from the first app .env
 * that sets it (video-curator, tau-support, virtual-support).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

function keyFromAppEnv(): string {
  for (const app of ["video-curator", "tau-support", "virtual-support"]) {
    for (const name of [".env.local", ".env"]) {
      const file = new URL(`../../apps/${app}/${name}`, import.meta.url);
      if (!fs.existsSync(file)) continue;
      const line = fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .find((l) => l.startsWith("OPENAI_API_KEY="));
      const value = line?.slice("OPENAI_API_KEY=".length).trim().replace(/^["']|["']$/g, "");
      if (value) return value;
    }
  }
  return "";
}

export default defineConfig({
  resolve: {
    alias: {
      // App modules import the package; point them at source like the dev server does.
      "@workspace/ai-client/server": fileURLToPath(new URL("./src/server.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["scripts/**/*.smoke.ts"],
    testTimeout: 180_000,
    env: {
      OPENAI_API_KEY: process.env.OPENAI_API_KEY || keyFromAppEnv(),
      SMOKE_LABEL: process.env.SMOKE_LABEL ?? "run",
      // Match `pnpm dev` on Windows (corporate TLS interception).
      ...(process.platform === "win32" && process.env.PLATFORM_STRICT_TLS !== "1"
        ? { NODE_TLS_REJECT_UNAUTHORIZED: "0" }
        : {}),
    },
  },
});
