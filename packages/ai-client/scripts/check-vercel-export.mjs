// Postbuild guard: imports the built Vercel entry the way an ESM app does.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const entry = require.resolve("../vercel.cjs");
const mod = await import(pathToFileURL(entry).href);

for (const name of ["createChatRoute", "createChatBridge"]) {
  if (typeof mod[name] !== "function") {
    console.error(`@workspace/ai-client/vercel: "${name}" is not a function in ESM import`);
    process.exit(1);
  }
}
console.log("@workspace/ai-client/vercel exports OK");
