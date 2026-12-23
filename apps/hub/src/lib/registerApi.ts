import { authFetch, getPlatformClient } from "@workspace/auth/client";

export type PublicGroup = {
  id: string;
  name: string;
  slug: string;
  toolIds: string[];
};

async function parseJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | { error?: string }
    | null;
  if (!res.ok) {
    throw new Error(
      (body && "error" in body && body.error) ||
        `Request failed (${res.status})`
    );
  }
  return body as T;
}

export async function fetchPublicGroups(): Promise<PublicGroup[]> {
  const res = await fetch("/api/register?resource=groups");
  const data = await parseJson<{ groups: PublicGroup[] }>(res);
  return (data.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    slug: g.slug,
    toolIds: Array.isArray(g.toolIds) ? g.toolIds.map(String) : [],
  }));
}

export async function registerAccount(input: {
  email: string;
  password: string;
  requestedGroupId: string;
}): Promise<{ userId: string }> {
  const res = await fetch("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson<{ userId: string }>(res);
}

/** Signed-in pending user picks the team they ask to join. */
export async function chooseRequestedTeam(
  requestedGroupId: string
): Promise<{ requestedGroupId: string }> {
  const res = await authFetch("/api/register", {
    method: "POST",
    body: JSON.stringify({ action: "chooseTeam", requestedGroupId }),
  });
  return parseJson<{ requestedGroupId: string }>(res);
}

/** The team the signed-in user asked to join, or null (RLS: own profile only). */
export async function fetchMyRequestedTeamId(): Promise<string | null> {
  const client = getPlatformClient();
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session) return null;
  const { data, error } = await client
    .from("profiles")
    .select("requested_group_id")
    .eq("id", session.user.id)
    .maybeSingle();
  if (error) throw error;
  return data?.requested_group_id ? String(data.requested_group_id) : null;
}
