/// <reference types="node" />
import { createChatRoute } from "@workspace/ai-client/vercel";
import { withPlatformAuth } from "@workspace/auth/server";

/**
 * Replace `your-tool-id` with the same id used in:
 * - apps/hub/src/tools.config.ts
 * - ToolAuthGate in src/main.tsx
 * - group_tools rows for this tool
 * - the `toolIds` of this tool's tasks in packages/ai-client/src/server/tasks.ts
 */
const TOOL_ID = "your-tool-id";

export default createChatRoute({ toolId: TOOL_ID, withAuth: withPlatformAuth });
