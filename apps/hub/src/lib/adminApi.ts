import { authFetch } from "@workspace/auth/client";
import { HUB_PROD_URL } from "@workspace/ui";

export type AdminGroupSummary = {
  id: string;
  name: string;
  slug: string;
};

export type AccountStatus = "pending" | "approved" | "rejected";

export type AdminUserRow = {
  id: string;
  email: string;
  displayName: string | null;
  status: AccountStatus;
  requestedGroupId: string | null;
  passwordSet: boolean;
  inviteLink: string | null;
  groups: AdminGroupSummary[];
};

export type AdminGroupRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  toolIds: string[];
  memberCount: number;
};

async function parseJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | { error?: string }
    | null;
  if (!res.ok) {
    throw new Error(
      (body && "error" in body && body.error) ||
        `Admin request failed (${res.status})`
    );
  }
  return body as T;
}

export async function fetchAdminUsers(): Promise<AdminUserRow[]> {
  const res = await authFetch("/api/admin?resource=users");
  const data = await parseJson<{ users: AdminUserRow[] }>(res);
  return data.users ?? [];
}

export async function fetchAdminGroups(): Promise<AdminGroupRow[]> {
  const res = await authFetch("/api/admin?resource=groups");
  const data = await parseJson<{ groups: AdminGroupRow[] }>(res);
  return data.groups ?? [];
}

export async function createGroup(input: {
  name: string;
  slug?: string;
  description?: string | null;
  toolIds: string[];
}): Promise<AdminGroupRow> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "createGroup", ...input }),
  });
  const data = await parseJson<{ group: AdminGroupRow }>(res);
  return data.group;
}

export async function updateGroup(input: {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  toolIds: string[];
}): Promise<AdminGroupRow> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "updateGroup", ...input }),
  });
  const data = await parseJson<{ group: AdminGroupRow }>(res);
  return data.group;
}

export async function saveUserGroups(
  userId: string,
  groupIds: string[]
): Promise<AdminGroupSummary[]> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({
      action: "setUserGroups",
      userId,
      groupIds,
    }),
  });
  const data = await parseJson<{ groups: AdminGroupSummary[] }>(res);
  return data.groups ?? [];
}

export async function saveGroupMembers(
  groupId: string,
  userIds: string[]
): Promise<{ memberCount: number }> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({
      action: "setGroupMembers",
      groupId,
      userIds,
    }),
  });
  return parseJson<{ memberCount: number }>(res);
}

/**
 * Hub set-password URL for invite redirects (must be allowlisted in Supabase Auth).
 * Always uses the live hub — never `window.location.origin` — so invite emails
 * work when the admin creates users from localhost.
 */
export function inviteSetPasswordRedirectTo(): string {
  const fromEnv =
    typeof import.meta.env.VITE_HUB_URL === "string"
      ? import.meta.env.VITE_HUB_URL.trim()
      : "";
  const origin = (fromEnv || HUB_PROD_URL).replace(/\/$/, "");
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return `${HUB_PROD_URL.replace(/\/$/, "")}/auth/set-password`;
  }
  return `${origin}/auth/set-password`;
}

export async function inviteAdminUser(input: {
  email: string;
  groupIds: string[];
}): Promise<{
  user: AdminUserRow;
  actionLink: string | null;
}> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({
      action: "inviteUser",
      ...input,
      redirectTo: inviteSetPasswordRedirectTo(),
    }),
  });
  return parseJson<{
    user: AdminUserRow;
    actionLink: string | null;
  }>(res);
}

export async function sendAdminInviteEmail(email: string): Promise<{
  emailSent: boolean;
  actionLink: string | null;
  user: AdminUserRow;
}> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({
      action: "sendInviteEmail",
      email,
      redirectTo: inviteSetPasswordRedirectTo(),
    }),
  });
  return parseJson<{
    emailSent: boolean;
    actionLink: string | null;
    user: AdminUserRow;
  }>(res);
}

/** Create/return durable invite link for an approved user without a password. */
export async function ensureAdminInviteLink(userId: string): Promise<string> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({
      action: "ensureInviteLink",
      userId,
      redirectTo: inviteSetPasswordRedirectTo(),
    }),
  });
  const data = await parseJson<{ actionLink: string }>(res);
  return data.actionLink;
}

export async function approveAdminUser(input: {
  userId: string;
  groupIds?: string[];
}): Promise<AdminUserRow> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "approveUser", ...input }),
  });
  const data = await parseJson<{ user: AdminUserRow }>(res);
  return data.user;
}

export async function rejectAdminUser(userId: string): Promise<AdminUserRow> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "rejectUser", userId }),
  });
  const data = await parseJson<{ user: AdminUserRow }>(res);
  return data.user;
}

export async function removeAdminUser(userId: string): Promise<void> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "removeUser", userId }),
  });
  await parseJson<{ removed: true }>(res);
}

/** University login whitelist entry (login email is `x@mail.tau.ac.il`). */
export type AllowedEmailRow = {
  email: string;
  username: string;
  groups: AdminGroupSummary[];
  addedAt: string;
  claimed: boolean;
};

export async function fetchAllowedEmails(): Promise<AllowedEmailRow[]> {
  const res = await authFetch("/api/admin?resource=whitelist");
  const data = await parseJson<{ entries: AllowedEmailRow[] }>(res);
  return data.entries ?? [];
}

/** `emails` may be pasted text; the server splits it and maps tauex to the login email. */
export async function addAllowedEmails(input: {
  emails: string;
  groupIds: string[];
}): Promise<{ added: string[] }> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "addAllowedEmails", ...input }),
  });
  return parseJson<{ added: string[] }>(res);
}

export async function removeAllowedEmail(email: string): Promise<void> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "removeAllowedEmail", email }),
  });
  await parseJson<{ removed: true }>(res);
}

/** Moves a tauex account's login email to mail.tau.ac.il (university login). */
export async function moveUserToUniversityLogin(userId: string): Promise<string> {
  const res = await authFetch("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "moveToUniversityLogin", userId }),
  });
  const data = await parseJson<{ email: string }>(res);
  return data.email;
}
