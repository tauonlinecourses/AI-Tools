import { authFetch } from "@workspace/auth/client";

/** Off until Google sign-in is set up in Supabase (see security.md). */
export const UNIVERSITY_LOGIN_ENABLED =
  (import.meta.env.VITE_UNIVERSITY_LOGIN as string | undefined)?.trim() === "1";

export type FinishUniversityLoginResult =
  | { status: "none" }
  | { status: "ok" }
  | { status: "renamed"; email: string }
  | { status: "duplicate"; username: string }
  | { status: "mismatch"; googleEmail: string };

/** Server step right after a university login (see server/universityLogin.ts). */
export async function finishUniversityLogin(): Promise<FinishUniversityLoginResult> {
  const res = await authFetch("/api/register", {
    method: "POST",
    body: JSON.stringify({ action: "finishUniversityLogin" }),
  });
  const body = (await res.json().catch(() => null)) as
    | (FinishUniversityLoginResult & { error?: string })
    | null;
  if (!res.ok || !body) {
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return body;
}

/** One-time message for the login page (survives the sign-out redirect). */
const NOTICE_KEY = "hub.universityLoginNotice";

export type UniversityLoginNotice = "duplicate";

export function setUniversityLoginNotice(notice: UniversityLoginNotice): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, notice);
  } catch {
    // Storage blocked: the message is skipped, sign-in still works.
  }
}

export function takeUniversityLoginNotice(): UniversityLoginNotice | null {
  try {
    const value = sessionStorage.getItem(NOTICE_KEY);
    sessionStorage.removeItem(NOTICE_KEY);
    return value === "duplicate" ? value : null;
  } catch {
    return null;
  }
}
