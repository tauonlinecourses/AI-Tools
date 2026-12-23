/**
 * Public self-registration ops (service_role). No caller auth: used by `/api/register`.
 */
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
  isAdminGroupSlug,
  isUniversityEmail,
  toUniversityLoginEmail,
} from "@workspace/auth/server";
import { ensureProfileStatus } from "./admin/profiles";
import type { AdminGroupSummary } from "./admin/types";

export type PublicGroupRow = AdminGroupSummary & { toolIds: string[] };

/** Public groups list for self-registration + hub catalog strip (excludes Admin). */
export async function listPublicGroups(): Promise<PublicGroupRow[]> {
  const admin = serviceClient();
  const [
    { data: groups, error: gErr },
    { data: tools, error: tErr },
  ] = await Promise.all([
    admin.from("groups").select("id, name, slug").order("name"),
    admin.from("group_tools").select("group_id, tool_id"),
  ]);
  if (gErr) throw gErr;
  if (tErr) throw tErr;

  const toolMap = new Map<string, string[]>();
  for (const row of tools ?? []) {
    const id = String(row.group_id);
    const list = toolMap.get(id) ?? [];
    list.push(String(row.tool_id));
    toolMap.set(id, list);
  }

  const LEARNING_SYSTEMS_SLUG = "learning-systems-team";

  return (groups ?? [])
    .filter((g) => !isAdminGroupSlug(String(g.slug)))
    .map((g) => ({
      id: String(g.id),
      name: String(g.name),
      slug: String(g.slug),
      toolIds: (toolMap.get(String(g.id)) ?? []).sort(),
    }))
    .sort((a, b) => {
      if (a.slug === LEARNING_SYSTEMS_SLUG) return -1;
      if (b.slug === LEARNING_SYSTEMS_SLUG) return 1;
      return a.name.localeCompare(b.name, "he");
    });
}

export async function registerPendingUser(input: {
  email: string;
  password: string;
  requestedGroupId: string;
}): Promise<{ userId: string }> {
  // New accounts get the university login email (tauex -> mail.tau.ac.il),
  // so password and Google sign-in end up on the same account.
  const email = toUniversityLoginEmail(input.email);
  const password = input.password;
  const requestedGroupId = input.requestedGroupId.trim();

  if (!email || !email.includes("@")) {
    throw new AuthError("A valid email is required", 400);
  }
  if (!isUniversityEmail(email)) {
    throw new AuthError("Use your Tel Aviv University email (tauex)", 400);
  }
  if (!password || password.length < 6) {
    throw new AuthError("Password must be at least 6 characters", 400);
  }
  if (!requestedGroupId) {
    throw new AuthError("Select a team", 400);
  }

  await assertRequestableTeam(requestedGroupId);
  const admin = serviceClient();

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    // app_metadata, not user_metadata: only the service role can set it, and
    // the handle_new_user trigger reads status and team from there.
    app_metadata: {
      status: "pending",
      requested_group_id: requestedGroupId,
    },
  });
  if (error) {
    const msg = error.message || "Registration failed";
    const status =
      msg.toLowerCase().includes("already") ||
      msg.toLowerCase().includes("registered")
        ? 409
        : 400;
    throw new AuthError(msg, status);
  }
  if (!data.user) throw new AuthError("Registration failed", 500);

  await ensureProfileStatus(data.user.id, "pending", requestedGroupId);
  // Password was set at registration — do not offer a durable invite link.
  const { error: pwErr } = await admin
    .from("profiles")
    .update({ password_set_at: new Date().toISOString(), invite_token: null })
    .eq("id", data.user.id);
  if (pwErr) throw pwErr;
  return { userId: data.user.id };
}

/** A team a new user may ask to join: it exists and is not the Admin team. */
async function assertRequestableTeam(groupId: string): Promise<void> {
  const { data: group, error } = await serviceClient()
    .from("groups")
    .select("id, slug")
    .eq("id", groupId)
    .maybeSingle();
  if (error) throw error;
  if (!group) throw new AuthError("Team not found", 400);
  if (isAdminGroupSlug(String(group.slug))) {
    throw new AuthError("Cannot self-register into the Admin team", 400);
  }
}

/**
 * A pending user (e.g. first university login, not on the whitelist) picks
 * the team they ask to join. Only works while the account is pending; the
 * admin still approves and can choose other teams.
 */
export async function chooseRequestedTeam(input: {
  userId: string;
  requestedGroupId: string;
}): Promise<{ requestedGroupId: string }> {
  const requestedGroupId = input.requestedGroupId.trim();
  if (!requestedGroupId) throw new AuthError("Select a team", 400);
  await assertRequestableTeam(requestedGroupId);

  const { data, error } = await serviceClient()
    .from("profiles")
    .update({ requested_group_id: requestedGroupId })
    .eq("id", input.userId)
    .eq("status", "pending")
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new AuthError("Only accounts waiting for approval can choose a team", 409);
  }
  return { requestedGroupId };
}
