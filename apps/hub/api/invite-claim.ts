/// <reference types="node" />
import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
} from "@workspace/auth/server";
import {
  claimInviteToken,
  markInvitePasswordSet,
} from "../server/admin/inviteTokens";

/**
 * Public invite endpoints (no admin JWT):
 * - POST { action: "claim", token } → one-time OTP hash for verifyOtp
 * - POST { action: "complete", accessToken } → clear durable token after password set
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body =
      typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const action = String(body?.action ?? "claim");

    if (action === "claim") {
      const result = await claimInviteToken(String(body?.token ?? ""));
      return res.status(200).json({
        email: result.email,
        tokenHash: result.tokenHash,
        type: result.type,
      });
    }

    if (action === "complete") {
      const accessToken = String(body?.accessToken ?? "").trim();
      if (!accessToken) {
        throw new AuthError("Missing session", 401);
      }
      const admin = serviceClient();
      const { data, error } = await admin.auth.getUser(accessToken);
      if (error || !data.user?.id) {
        throw new AuthError("Invalid session", 401);
      }
      await markInvitePasswordSet(data.user.id);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "action must be 'claim' or 'complete'" });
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
