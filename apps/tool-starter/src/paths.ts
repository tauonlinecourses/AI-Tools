/**
 * Where this tool lives inside the hub (same origin as the Tools Hub).
 * Rename when copying: `STARTER` → your tool's prefix (e.g. `GLOSSARY_BASE`),
 * and the values → your tool id.
 */
export const STARTER_TOOL_ID = "tool-starter";

/** Hub-hosted base path. Must equal `hubPath` in apps/hub/src/tools.config.ts. */
export const STARTER_BASE = "/tool-starter";

export function starterHomePath(): string {
  return STARTER_BASE;
}
