/**
 * Finishes a university (Google) login, server side (service role).
 *
 * Accounts always keep the person's `x@tauex.tau.ac.il` email (mail and
 * password resets go there). Google reports `x@mail.tau.ac.il`; that is only
 * how the Google login is recognized, by Google's own id, not by email.
 *
 * - New account made by Google (email still mail.tau.ac.il):
 *   - an older account with the same username exists -> remove the new one;
 *     the person signs in with their password and connects instead;
 *   - otherwise -> switch its email to the tauex address.
 * - Existing account that connected Google: the Google username must match the
 *   account's username, so a wrong Google account is not attached by mistake.
 */
import {
  AuthError,
  createPlatformServiceClient as serviceClient,
  UNIVERSITY_LOGIN_DOMAIN,
  UNIVERSITY_STAFF_DOMAIN,
} from "@workspace/auth/server";

export type FinishUniversityLoginResult =
  /** No Google login on this account: nothing to do. */
  | { status: "none" }
  /** Google login matches the account. */
  | { status: "ok" }
  /** New account: its email is now the tauex address (refresh the session). */
  | { status: "renamed"; email: string }
  /** New account removed: an older account has this username. */
  | { status: "duplicate"; username: string }
  /** The connected Google account belongs to another username: disconnect it. */
  | { status: "mismatch"; googleEmail: string };

function splitEmail(email: string): { username: string; domain: string } {
  const clean = email.trim().toLowerCase();
  const at = clean.lastIndexOf("@");
  return at < 0
    ? { username: clean, domain: "" }
    : { username: clean.slice(0, at), domain: clean.slice(at + 1) };
}

export async function finishUniversityLogin(input: {
  userId: string;
}): Promise<FinishUniversityLoginResult> {
  const admin = serviceClient();
  const { data, error } = await admin.auth.admin.getUserById(input.userId);
  if (error) throw error;
  const user = data.user;
  if (!user) throw new AuthError("User not found", 404);

  const google = (user.identities ?? []).find((i) => i.provider === "google");
  if (!google) return { status: "none" };

  const googleEmail = String(google.identity_data?.email ?? "").trim().toLowerCase();
  const fromGoogle = splitEmail(googleEmail);
  const account = splitEmail(user.email ?? "");

  // A brand-new account made by this Google login.
  if (account.domain === UNIVERSITY_LOGIN_DOMAIN) {
    const staffEmail = `${account.username}@${UNIVERSITY_STAFF_DOMAIN}`;
    const { data: list, error: listErr } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (listErr) throw listErr;
    const older = (list.users ?? []).find(
      (u) => u.id !== user.id && (u.email ?? "").trim().toLowerCase() === staffEmail
    );
    if (older) {
      const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
      if (delErr) throw delErr;
      return { status: "duplicate", username: account.username };
    }
    const { error: upErr } = await admin.auth.admin.updateUserById(user.id, {
      email: staffEmail,
      email_confirm: true,
    });
    if (upErr) throw new AuthError(upErr.message || "Could not finish sign-in", 400);
    return { status: "renamed", email: staffEmail };
  }

  if (!googleEmail || fromGoogle.username !== account.username) {
    return { status: "mismatch", googleEmail };
  }
  return { status: "ok" };
}
