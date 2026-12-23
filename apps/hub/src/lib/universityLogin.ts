import { authFetch } from "@workspace/auth/client";

const TESTER_KEY = "hub.universityLoginTester";

/**
 * Testers on the live site before the button is on for everyone: opening the
 * hub with `?uni=1` remembers it in this browser (`?uni=0` forgets it).
 */
function readTesterSwitch(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const param = new URLSearchParams(window.location.search).get("uni");
    if (param === "1") localStorage.setItem(TESTER_KEY, "1");
    if (param === "0") localStorage.removeItem(TESTER_KEY);
    return localStorage.getItem(TESTER_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * University login button and "Connect university account": on for everyone
 * with `VITE_UNIVERSITY_LOGIN=1`, otherwise only for testers (`?uni=1`).
 */
export const UNIVERSITY_LOGIN_ENABLED =
  (import.meta.env.VITE_UNIVERSITY_LOGIN as string | undefined)?.trim() === "1" ||
  readTesterSwitch();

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
