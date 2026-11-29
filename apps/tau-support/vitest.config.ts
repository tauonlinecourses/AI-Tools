import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // The package export points Node at the compiled dist/ build, which does
      // not exist yet when CI runs tests (build comes after). Tests use source.
      "@workspace/ai-client/server": fileURLToPath(
        new URL("../../packages/ai-client/src/server.ts", import.meta.url)
      ),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "server/**/*.test.ts"],
  },
});
