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

async function loadPendingInviteProfile(token: string): Promise<{
  userId: string;
  email: string;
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

  return { userId: String(profile.id), email };
}

/** Validate a durable invite token without signing the user in. */
export async function peekInviteToken(token: string): Promise<{ email: string }> {
  const { email } = await loadPendingInviteProfile(token);
  return { email };
}

/**
 * Set the invitee's password via service_role (no client Auth session required).
 * Consumes this exact invite token afterward so the link cannot be reused.
 */
export async function setPasswordWithInviteToken(input: {
  token: string;
  password: string;
}): Promise<{ email: string }> {
  const password = input.password;
  if (!password || password.length < 6) {
    throw new AuthError("Password must be at least 6 characters", 400);
  }

  const token = input.token.trim();
  const { userId, email } = await loadPendingInviteProfile(token);
  const admin = serviceClient();
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) {
    throw new AuthError(error.message || "Could not set password", 400);
  }

  // Consume only this token while it is still pending. If 0 rows, the link was
  // already used (or raced) — treat as spent even though Auth password exists.
  const { data: cleared, error: clearErr } = await admin
    .from("profiles")
    .update({
      invite_token: null,
      password_set_at: new Date().toISOString(),
    })
    .eq("id", userId)
    .eq("invite_token", token)
    .is("password_set_at", null)
    .select("id");
  if (clearErr) throw clearErr;
  if (!cleared?.length) {
    throw new AuthError(
      "This invite link is no longer valid. Ask your admin for a new one.",
      410
    );
  }

  return { email };
}

/** Clear the durable token after the invited user successfully sets a password. */
export async function markInvitePasswordSet(userId: string): Promise<void> {
  const admin = serviceClient();
  const { data, error } = await admin
    .from("profiles")
    .update({
      invite_token: null,
      password_set_at: new Date().toISOString(),
    })
    .eq("id", userId)
    .select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new AuthError("Could not finalize invite password", 500);
  }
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
