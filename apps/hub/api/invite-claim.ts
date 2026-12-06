/// <reference types="node" />
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { AuthError } from "@workspace/auth/server";
import {
  peekInviteToken,
  setPasswordWithInviteToken,
} from "../server/admin/inviteTokens";

/**
 * Public invite endpoints (no admin JWT):
 * - POST { action: "peek", token } → validate link / return email
 * - POST { action: "setPassword", token, password } → set password server-side
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body =
      typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const action = String(body?.action ?? "peek");

    if (action === "peek" || action === "claim") {
      // "claim" kept as an alias for older clients; we no longer mint a session.
      const result = await peekInviteToken(String(body?.token ?? ""));
      return res.status(200).json({ email: result.email });
    }

    if (action === "setPassword") {
      const result = await setPasswordWithInviteToken({
        token: String(body?.token ?? ""),
        password: String(body?.password ?? ""),
      });
      return res.status(200).json({ email: result.email, ok: true });
    }

    return res
      .status(400)
      .json({ error: "action must be 'peek' or 'setPassword'" });
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err instanceof SyntaxError) {
      return res.status(400).json({ error: "Invalid JSON body" });
    }
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Invite claim failed",
    });
  }
}
