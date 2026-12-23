import { useEffect, useRef } from "react";
import {
  disconnectUniversityAccount,
  getPlatformClient,
  hasUniversityLogin,
} from "@workspace/auth/client";
import { usePlatformAuth } from "@workspace/auth/react";
import {
  finishUniversityLogin,
  setUniversityLoginNotice,
} from "../lib/universityLogin";

/**
 * Runs once per account and set of logins, after a university (Google) login
 * or after connecting one. Keeps the account on its tauex email, removes a
 * duplicate new account, and disconnects a Google account of another
 * username. Renders nothing.
 */
export function UniversityLoginFinisher() {
  const { session, signOut, refreshAccountStatus } = usePlatformAuth();
  const handled = useRef(new Set<string>());

  const user = session?.user ?? null;
  const providers = Array.isArray(user?.app_metadata?.providers)
    ? (user?.app_metadata?.providers as string[]).join(",")
    : "";
  const key = user ? `${user.id}:${user.email ?? ""}:${providers}` : "";

  useEffect(() => {
    if (!user || !hasUniversityLogin(user) || handled.current.has(key)) return;
    handled.current.add(key);
    void (async () => {
      try {
        const result = await finishUniversityLogin();
        if (result.status === "renamed") {
          // New email (tauex) goes into a fresh session token.
          await getPlatformClient().auth.refreshSession();
          await refreshAccountStatus();
        } else if (result.status === "duplicate") {
          setUniversityLoginNotice("duplicate");
          await signOut().catch(() => undefined);
        } else if (result.status === "mismatch") {
          await disconnectUniversityAccount();
          await getPlatformClient().auth.refreshSession();
          window.alert(
            `The university account ${result.googleEmail || ""} does not match this account's username, so it was not connected.\n` +
              "החשבון האוניברסיטאי לא תואם לשם המשתמש של החשבון הזה, ולכן לא חובר."
          );
        }
      } catch (err) {
        // Not fatal: the login itself worked. Retry on the next page load.
        handled.current.delete(key);
        console.error("University login finish failed", err);
      }
    })();
  }, [key, user, signOut, refreshAccountStatus]);

  return null;
}
