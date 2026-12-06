import {
  isPlatformConfigured,
  signInWithPassword,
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

/** Validate a durable invite link without creating a browser session. */
export async function peekDurableInvite(token: string): Promise<{ email: string }> {
  if (!isPlatformConfigured()) {
    throw new Error("Platform auth is not configured");
  }
  const res = await fetch("/api/invite-claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "peek", token }),
  });
  return parseJson<{ email: string }>(res);
}

/**
 * Set password for a durable invite (server-side), then sign in with that
 * email + password. Avoids client `updateUser` / "Auth session missing".
 */
export async function setPasswordWithDurableInvite(
  token: string,
  password: string
): Promise<void> {
  if (!isPlatformConfigured()) {
    throw new Error("Platform auth is not configured");
  }
  const res = await fetch("/api/invite-claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "setPassword", token, password }),
  });
  const data = await parseJson<{ email: string; ok: boolean }>(res);
  await signInWithPassword(data.email, password);
}

export function inviteTokenFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const fromSearch = new URLSearchParams(window.location.search).get("invite");
  if (fromSearch?.trim()) return fromSearch.trim();
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return null;
  return new URLSearchParams(hash).get("invite")?.trim() || null;
}
