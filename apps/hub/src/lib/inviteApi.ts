import {
  getPlatformClient,
  isPlatformConfigured,
} from "@workspace/auth/client";

async function parseJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | { error?: string }
    | null;
  if (!res.ok) {
    throw new Error(
      (body && "error" in body && body.error) ||
        `Invite request failed (${res.status})`
    );
  }
  return body as T;
}

/** Open a durable invite link: mint a fresh session via verifyOtp. */
export async function claimDurableInvite(token: string): Promise<void> {
  if (!isPlatformConfigured()) {
    throw new Error("Platform auth is not configured");
  }
  const res = await fetch("/api/invite-claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "claim", token }),
  });
  const data = await parseJson<{
    tokenHash: string;
    type: "magiclink";
  }>(res);

  const { error } = await getPlatformClient().auth.verifyOtp({
    token_hash: data.tokenHash,
    type: data.type,
  });
  if (error) throw error;
}

/** Invalidate the durable invite after the user successfully sets a password. */
export async function completeDurableInvite(): Promise<void> {
  if (!isPlatformConfigured()) return;
  const { data, error } = await getPlatformClient().auth.getSession();
  if (error) throw error;
  const accessToken = data.session?.access_token;
  if (!accessToken) return;

  const res = await fetch("/api/invite-claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "complete", accessToken }),
  });
  await parseJson<{ ok: boolean }>(res);
}

export function inviteTokenFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const fromSearch = new URLSearchParams(window.location.search).get("invite");
  if (fromSearch?.trim()) return fromSearch.trim();
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return null;
  return new URLSearchParams(hash).get("invite")?.trim() || null;
}
