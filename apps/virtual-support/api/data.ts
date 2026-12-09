/// <reference types="node" />
/**
 * Thin Vercel entry for Virtual Support data BFF.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { AuthError, requireToolAccessFromRequest } from "@workspace/auth/server";
import { DATA_GENERIC_ERROR, DataActionError } from "../server/dataErrors.js";

const TOOL_ID = "virtual-support";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  let action = "";
  try {
    try {
      await requireToolAccessFromRequest(req, TOOL_ID);
    } catch (err: unknown) {
      if (err instanceof AuthError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      const message = err instanceof Error ? err.message : "Unauthorized";
      return res.status(401).json({ error: message });
    }

    let body: unknown;
    try {
      body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    } catch {
      return res.status(400).json({ error: "Invalid JSON body" });
    }
    const record =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    action = typeof record.action === "string" ? record.action : "";
    if (!action) {
      return res.status(400).json({ error: "Missing action" });
    }

    const { runDataAction } = await import("../server/dataHandler.js");
    const result = await runDataAction(action, record.payload);
    return res.status(200).json(result);
  } catch (err: unknown) {
    // Bad input is safe to show; anything else (database, storage, OpenAI)
    // stays in the server log and users get a plain message.
    if (err instanceof DataActionError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error(
      JSON.stringify({
        event: "vs_data_failed",
        action,
        message: err instanceof Error ? err.message : String(err),
      })
    );
    return res.status(500).json({ error: DATA_GENERIC_ERROR });
  }
}
