/**
 * CJS entry for `@workspace/ai-client/vercel`.
 *
 * Plain `exports.name = …` assignments let Node's CJS lexer expose named
 * exports, so `import { createChatRoute } from "@workspace/ai-client/vercel"`
 * works in apps with `"type": "module"` (a bare default export there arrives
 * as `{ default: fn }` and crashes with FUNCTION_INVOCATION_FAILED).
 * scripts/check-vercel-export.mjs verifies this after every build.
 */
const mod = require("./dist/vercel.js");

exports.createChatRoute = mod.createChatRoute;
exports.createChatBridge = mod.createChatBridge;
