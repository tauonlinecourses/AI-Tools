/**
 * University login whitelist (service_role): addresses an admin approves before
 * their first login, with their teams. On that first login the database
 * trigger (migration 029) approves the account and adds the teams.
 */
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
  isUniversityEmail,
  toUniversityLoginEmail,
} from "@workspace/auth/server";
import type { AdminGroupSummary } from "./types";

export type AllowedEmailRow = {
  /** Login email (`x@mail.tau.ac.il`). */
  email: string;
  /** What people know: the part before `@`. */
  username: string;
  groups: AdminGroupSummary[];
  addedAt: string;
  /** True once this person has signed in (the entry did its job). */
  claimed: boolean;
};

const MAX_EMAILS_PER_ADD = 200;

/** Splits pasted text (commas, spaces, new lines) into clean login emails. */
export function parseWhitelistEmails(raw: string | string[]): string[] {
  const parts = Array.isArray(raw) ? raw : raw.split(/[\s,;]+/);
  const out = new Set<string>();
  for (const part of parts) {
    const trimmed = String(part).trim();
    if (trimmed) out.add(toUniversityLoginEmail(trimmed));
  }
  return [...out];
}

export async function listAllowedEmails(): Promise<AllowedEmailRow[]> {
  const admin = serviceClient();
  const [
    { data: rows, error: rErr },
    { data: links, error: lErr },
    { data: groups, error: gErr },
  ] = await Promise.all([
    admin
      .from("allowed_emails")
      .select("email, added_at, claimed_by")
      .order("email"),
    admin.from("allowed_email_groups").select("email, group_id"),
    admin.from("groups").select("id, name, slug"),
  ]);
  if (rErr) throw rErr;
  if (lErr) throw lErr;
  if (gErr) throw gErr;

  const groupById = new Map(
    (groups ?? []).map((g) => [
      String(g.id),
      { id: String(g.id), name: String(g.name), slug: String(g.slug) },
    ])
  );
  const groupsByEmail = new Map<string, AdminGroupSummary[]>();
  for (const link of links ?? []) {
    const group = groupById.get(String(link.group_id));
    if (!group) continue;
    const list = groupsByEmail.get(String(link.email)) ?? [];
    list.push(group);
    groupsByEmail.set(String(link.email), list);
  }

  return (rows ?? []).map((row) => {
    const email = String(row.email);
    return {
      email,
      username: email.split("@")[0],
      groups: (groupsByEmail.get(email) ?? []).sort((a, b) =>
        a.name.localeCompare(b.name, "he")
      ),
      addedAt: String(row.added_at),
      claimed: row.claimed_by != null,
    };
  });
}

/** Login emails (either TAU form) that already belong to an account. */
async function emailsWithAccounts(emails: string[]): Promise<Set<string>> {
  const { data, error } = await serviceClient().auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (error) throw error;
  const existing = new Set(
    (data.users ?? []).map((u) => toUniversityLoginEmail(u.email ?? ""))
  );
  return new Set(emails.filter((e) => existing.has(e)));
}

/**
 * Adds addresses (or replaces the teams of ones already listed). Addresses
 * that already have an account are refused: edit that user's teams instead.
 */
export async function addAllowedEmails(input: {
  emails: string | string[];
  groupIds: string[];
  actorId: string;
}): Promise<{ added: string[] }> {
  const emails = parseWhitelistEmails(input.emails);
  const groupIds = [...new Set(input.groupIds.map((id) => id.trim()).filter(Boolean))];

  if (emails.length === 0) throw new AuthError("Enter at least one email", 400);
  if (emails.length > MAX_EMAILS_PER_ADD) {
    throw new AuthError(`Add at most ${MAX_EMAILS_PER_ADD} emails at a time`, 400);
  }
  const invalid = emails.filter((e) => !isUniversityEmail(e));
  if (invalid.length > 0) {
    throw new AuthError(
      `Only Tel Aviv University emails (tauex) can be added: ${invalid.join(", ")}`,
      400
    );
  }
  if (groupIds.length === 0) throw new AuthError("Select at least one team", 400);

  const admin = serviceClient();
  const { data: groups, error: gErr } = await admin
    .from("groups")
    .select("id")
    .in("id", groupIds);
  if (gErr) throw gErr;
  if ((groups ?? []).length !== groupIds.length) {
    throw new AuthError("Team not found", 400);
  }

  const taken = await emailsWithAccounts(emails);
  if (taken.size > 0) {
    throw new AuthError(
      `Already have an account (edit their teams in the users list): ${[...taken]
        .map((e) => e.split("@")[0])
        .join(", ")}`,
      409
    );
  }

  const { error: upErr } = await admin.from("allowed_emails").upsert(
    emails.map((email) => ({ email, added_by: input.actorId })),
    { onConflict: "email", ignoreDuplicates: true }
  );
  if (upErr) throw upErr;

  const { error: delErr } = await admin
    .from("allowed_email_groups")
    .delete()
    .in("email", emails);
  if (delErr) throw delErr;

  const { error: linkErr } = await admin.from("allowed_email_groups").insert(
    emails.flatMap((email) => groupIds.map((group_id) => ({ email, group_id })))
  );
  if (linkErr) throw linkErr;

  return { added: emails };
}

export async function removeAllowedEmail(email: string): Promise<{ removed: true }> {
  const loginEmail = toUniversityLoginEmail(email);
  if (!loginEmail) throw new AuthError("email is required", 400);
  const { error } = await serviceClient()
    .from("allowed_emails")
    .delete()
    .eq("email", loginEmail);
  if (error) throw error;
  return { removed: true };
}
