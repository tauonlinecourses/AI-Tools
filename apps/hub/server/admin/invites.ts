/**
 * Hub admin invite ops (service_role). Callers must verify the requester is Admin first.
 */
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
} from "@workspace/auth/server";
import { resolveInviteRedirectTo } from "./hubOrigin";
import {
  assignInviteToken,
  durableInviteLink,
} from "./inviteTokens";
import { setUserGroups } from "./membership";
import { ensureProfileStatus } from "./profiles";
import type { AdminUserRow } from "./types";
import { listAdminUsers } from "./users";

/**
 * Create approved user + groups; returns a durable hub invite link that works
 * until the user sets a password (not a one-time Supabase OTP URL).
 */
export async function inviteUser(input: {
  email: string;
  groupIds: string[];
  redirectTo?: string | null;
}): Promise<{ user: AdminUserRow; actionLink: string | null }> {
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new AuthError("A valid email is required", 400);
  }
  const uniqueGroupIds = [
    ...new Set(input.groupIds.map((g) => g.trim()).filter(Boolean)),
  ];
  if (uniqueGroupIds.length === 0) {
    throw new AuthError("Select at least one team", 400);
  }

  const admin = serviceClient();
  const redirectTo = resolveInviteRedirectTo(input.redirectTo);

  // createUser (not generateLink) so the shareable URL is our durable hub link,
  // not a one-time Supabase invite OTP. Status goes in app_metadata: the
  // handle_new_user trigger ignores user_metadata, which clients can set.
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { status: "approved" },
  });
  if (created.error || !created.data.user?.id) {
    throw new AuthError(created.error?.message || "Invite failed", 400);
  }
  const userId = created.data.user.id;

  await ensureProfileStatus(userId, "approved", null);
  await setUserGroups(userId, uniqueGroupIds);
  const inviteToken = await assignInviteToken(userId);
  const actionLink = durableInviteLink(inviteToken, redirectTo);

  const users = await listAdminUsers();
  const user = users.find((u) => u.id === userId);
  if (!user) {
    throw new AuthError("User created but could not be loaded", 500);
  }

  return { user, actionLink };
}

/**
 * Send a real Supabase invite email for an already-created user.
 * Auth cannot mail an invite after `createUser`/`generateLink` created the
 * account, so we re-invite: delete + `inviteUserByEmail`, then restore groups /
 * approved status and assign a fresh durable hub link (email OTP stays one-time).
 */
export async function sendInviteEmail(input: {
  email: string;
  redirectTo?: string | null;
}): Promise<{
  emailSent: boolean;
  actionLink: string | null;
  user: AdminUserRow;
}> {
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new AuthError("A valid email is required", 400);
  }

  const existing = (await listAdminUsers()).find(
    (u) => u.email.trim().toLowerCase() === email
  );
  if (!existing) {
    throw new AuthError("User not found — create the user first", 404);
  }

  // Re-inviting deletes and recreates the account, so only allow it for an
  // approved user who has not started using that account yet.
  if (existing.status !== "approved") {
    throw new AuthError("Invite email is only for approved users", 409);
  }

  const groupIds = existing.groups.map((g) => g.id);
  const admin = serviceClient();
  // Opening the durable invite link signs the user in before a password exists,
  // so gate on password_set_at — not last_sign_in_at.
  const { data: profile, error: profileErr } = await admin
    .from("profiles")
    .select("password_set_at")
    .eq("id", existing.id)
    .maybeSingle();
  if (profileErr) throw profileErr;
  if (profile?.password_set_at) {
    throw new AuthError("This user has already set a password", 409);
  }

  const redirectTo = resolveInviteRedirectTo(input.redirectTo);

  const { error: delErr } = await admin.auth.admin.deleteUser(existing.id);
  if (delErr) {
    throw new AuthError(delErr.message || "Could not prepare invite email", 400);
  }

  // inviteUserByEmail can only set user_metadata, which the trigger ignores, so
  // the new profile starts pending; ensureProfileStatus approves it below.
  const invite = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
  });
  if (invite.error || !invite.data.user) {
    const message = invite.error?.message || "Invite email failed";
    // The account was already deleted, so try to put it back.
    try {
      await inviteUser({ email, groupIds, redirectTo });
    } catch {
      throw new AuthError(
        `${message}. The user could not be restored and must be created again.`,
        500
      );
    }
    throw new AuthError(message, 400);
  }

  const userId = invite.data.user.id;
  await ensureProfileStatus(userId, "approved", null);
  if (groupIds.length > 0) {
    await setUserGroups(userId, groupIds);
  }

  // Durable hub link remains usable until password is set (email OTP is still
  // one-time). Do not call generateLink(invite) — that would invalidate the
  // token embedded in the email Supabase just sent.
  const inviteToken = await assignInviteToken(userId);
  const actionLink = durableInviteLink(inviteToken, redirectTo);

  const users = await listAdminUsers();
  const user = users.find((u) => u.id === userId);
  if (!user) {
    throw new AuthError("Invite email sent but user could not be loaded", 500);
  }

  return { emailSent: true, actionLink, user };
}
