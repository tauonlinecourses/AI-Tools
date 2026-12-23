/// <reference types="node" />
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { AuthError, verifyPlatformRequest } from "@workspace/auth/server";
import {
  chooseRequestedTeam,
  listPublicGroups,
  registerPendingUser,
} from "../server/registerOps";
import { finishUniversityLogin } from "../server/universityLogin";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method === "GET") {
      const resource =
        typeof req.query.resource === "string" ? req.query.resource : "";
      if (resource === "groups") {
        return res.status(200).json({ groups: await listPublicGroups() });
      }
      return res.status(400).json({ error: "resource must be 'groups'" });
    }

    if (req.method === "POST") {
      const body =
        typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      // Signed-in pending user picking a team (university login).
      if (body?.action === "chooseTeam") {
        const verified = await verifyPlatformRequest(req);
        return res.status(200).json(
          await chooseRequestedTeam({
            userId: verified.user.id,
            requestedGroupId: String(body?.requestedGroupId ?? ""),
          })
        );
      }
      // Right after a university (Google) login: tauex email, duplicates, mismatch.
      if (body?.action === "finishUniversityLogin") {
        const verified = await verifyPlatformRequest(req);
        return res
          .status(200)
          .json(await finishUniversityLogin({ userId: verified.user.id }));
      }
      const result = await registerPendingUser({
        email: String(body?.email ?? ""),
        password: String(body?.password ?? ""),
        requestedGroupId: String(body?.requestedGroupId ?? ""),
      });
      return res.status(200).json(result);
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err instanceof SyntaxError) {
      return res.status(400).json({ error: "Invalid JSON body" });
    }
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Registration failed",
    });
  }
}
