/// <reference types="node" />
import { createChatRoute } from "@workspace/ai-client/vercel";
import { withPlatformAuth } from "@workspace/auth/server";

export default createChatRoute({ toolId: "virtual-support", withAuth: withPlatformAuth });
