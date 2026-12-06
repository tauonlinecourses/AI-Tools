/**
 * Durable invite tokens: reusable hub links until the user sets a password.
 * Supabase Auth invite/magic OTPs stay one-time; each claim mints a fresh one.
 */
import { randomBytes } from "node:crypto";
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
} from "@workspace/auth/server";
import { resolveInviteRedirectTo } from "./hubOrigin";

export function newInviteToken(): string {
  return randomBytes(32).toString("hex");
}

/** Hub URL the admin copies; works until password_set_at is set. */
export function durableInviteLink(
  token: string,
  redirectTo?: string | null
): string {
  const base = resolveInviteRedirectTo(redirectTo);
  const url = new URL(base);
  url.searchParams.set("invite", token);
  return url.toString();
}

/** Assign (or rotate) the durable invite token for a user who still needs a password. */
export async function assignInviteToken(userId: string): Promise<string> {
  const token = newInviteToken();
  const admin = serviceClient();
  const { error } = await admin
    .from("profiles")
    .update({
      invite_token: token,
      password_set_at: null,
    })
    .eq("id", userId);
  if (error) throw error;
  return token;
}

/**
 * Exchange a durable invite token for a one-time Auth OTP hash the client
 * verifies with `verifyOtp`. Fails once the password has been set.
 */
export async function claimInviteToken(token: string): Promise<{
  email: string;
  tokenHash: string;
  type: "magiclink";
}> {
  const raw = token.trim();
  if (!raw || raw.length < 32) {
    throw new AuthError("Invalid or expired invite link", 400);
  }

  const admin = serviceClient();
  const { data: profile, error: findErr } = await admin
    .from("profiles")
    .select("id, status, password_set_at, invite_token")
    .eq("invite_token", raw)
    .maybeSingle();
  if (findErr) throw findErr;

  if (!profile || profile.password_set_at) {
    throw new AuthError(
      "This invite link is no longer valid. Ask your admin for a new one.",
      410
    );
  }
  if (String(profile.status) !== "approved") {
    throw new AuthError("This invite link is no longer valid", 410);
  }

  const { data: authUser, error: userErr } = await admin.auth.admin.getUserById(
    String(profile.id)
  );
  if (userErr) throw userErr;
  const email = authUser.user?.email?.trim();
  if (!email) {
    throw new AuthError("Invite user has no email", 500);
  }

  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (error) {
    throw new AuthError(error.message || "Could not open invite", 400);
  }

  const tokenHash =
    (
      data as { properties?: { hashed_token?: string } } | null
    )?.properties?.hashed_token?.trim() || "";
  if (!tokenHash) {
    throw new AuthError("Could not open invite", 500);
  }

  return { email, tokenHash, type: "magiclink" };
}

/** Clear the durable token after the invited user successfully sets a password. */
export async function markInvitePasswordSet(userId: string): Promise<void> {
  const admin = serviceClient();
  const { error } = await admin
    .from("profiles")
    .update({
      invite_token: null,
      password_set_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (error) throw error;
}

/**
 * Return (and create if needed) a durable invite link for an approved user
 * who has not set a password yet.
 */
export async function ensureUserInviteLink(
  userId: string,
  redirectTo?: string | null
): Promise<string> {
  const id = userId.trim();
  if (!id) throw new AuthError("userId is required", 400);

  const admin = serviceClient();
  const { data: profile, error: findErr } = await admin
    .from("profiles")
    .select("id, status, password_set_at, invite_token")
    .eq("id", id)
    .maybeSingle();
  if (findErr) throw findErr;
  if (!profile) throw new AuthError("User profile not found", 404);
  if (profile.password_set_at) {
    throw new AuthError("This user has already set a password", 409);
  }
  if (String(profile.status) !== "approved") {
    throw new AuthError("Invite link is only for approved users", 409);
  }

  const token =
    typeof profile.invite_token === "string" && profile.invite_token.trim()
      ? profile.invite_token.trim()
      : await assignInviteToken(id);

  return durableInviteLink(token, redirectTo);
}
