/// <reference types="node" />
/**
 * Drupal Helper Page QA: fetch a page on the Innovative Learning site, check
 * its links and run the AI checks. Platform login + `drupal-tool` access.
 * See apps/drupal-tool/agents/qa-plan.md.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { withPlatformAuth } from "@workspace/auth/server";
import { QaInputError, runQaAction } from "../server/drupalQa/handler";

async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  let body: unknown = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Invalid JSON" });
    }
  }
  try {
    const result = await runQaAction(body);
    return res.status(200).json(result);
  } catch (err) {
    if (err instanceof QaInputError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(
      JSON.stringify({
        event: "drupal_qa_failed",
        action: (body as { action?: unknown } | null)?.action ?? null,
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return res.status(500).json({ error: "הבדיקה נכשלה. נסו שוב." });
  }
}

export default withPlatformAuth(handler, { toolId: "drupal-tool" });
