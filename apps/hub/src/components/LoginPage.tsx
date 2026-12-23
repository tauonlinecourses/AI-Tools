import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button, Input, Spinner } from "@workspace/ui";
import { usePlatformAuth } from "@workspace/auth/react";
import type { Locale } from "../i18n";
import { ui } from "../i18n";
import { SoftPageBg } from "./SoftPageBg";
import {
  takeUniversityLoginNotice,
  UNIVERSITY_LOGIN_ENABLED,
  type UniversityLoginNotice,
} from "../lib/universityLogin";

const DEFAULT_EMAIL =
  (import.meta.env.VITE_STAFF_LOGIN_EMAIL as string | undefined)?.trim() || "";


/**
 * Error Supabase sends back after a refused university login (e.g. a non-TAU
 * account), from the URL's query or hash. Removes it from the address bar.
 */
function takeLoginErrorFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const message =
    url.searchParams.get("error_description") ??
    hash.get("error_description") ??
    url.searchParams.get("error") ??
    hash.get("error");
  if (!message) return null;
  for (const key of ["error", "error_code", "error_description"]) {
    url.searchParams.delete(key);
  }
  url.hash = "";
  window.history.replaceState(null, "", url.toString());
  return message.replace(/\+/g, " ");
}

export function LoginPage({ locale }: { locale: Locale }) {
  const t = ui[locale];
  const { signIn, signInWithUniversity, configured, sessionEnded } =
    usePlatformAuth();
  const [email, setEmail] = useState(DEFAULT_EMAIL);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [universityError, setUniversityError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [notice, setNotice] = useState<UniversityLoginNotice | null>(null);
  const [showPassword, setShowPassword] = useState(!UNIVERSITY_LOGIN_ENABLED);

  useEffect(() => {
    const message = takeLoginErrorFromUrl();
    if (message) setUniversityError(message);
    const next = takeUniversityLoginNotice();
    if (next) {
      setNotice(next);
      setShowPassword(true);
    }
  }, []);

  async function handleUniversity() {
    if (redirecting) return;
    setUniversityError(null);
    setRedirecting(true);
    try {
      // Come back to this exact page (keeps a tool's returnUrl).
      await signInWithUniversity(window.location.href);
    } catch (err) {
      setUniversityError(err instanceof Error ? err.message : "Login failed");
      setRedirecting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  if (!configured) {
    return (
      <div className="relative min-h-screen flex items-center justify-center bg-white px-6" dir={t.dir}>
        <SoftPageBg />
        <p className="relative z-10 text-sm text-surface-600 max-w-md text-center">
          Platform auth is not configured. Set{" "}
          <code className="text-xs">VITE_PLATFORM_SUPABASE_URL</code> and{" "}
          <code className="text-xs">VITE_PLATFORM_SUPABASE_ANON_KEY</code>{" "}
          (Course-Builder project) on the hub.
        </p>
      </div>
    );
  }

  return (
    <div
      className="relative flex min-h-screen items-center justify-center bg-white px-6 pb-24"
      dir={t.dir}
      lang={t.htmlLang}
    >
      <SoftPageBg />
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative z-10 w-full max-w-md rounded-lg border border-surface-200 bg-white/95 p-6 shadow-[0_4px_6px_-4px_rgba(0,0,0,0.28)]"
      >
        <div className="mb-5 flex flex-col items-center text-center">
          <img src="/logo-heb.png" alt="Feynman" className="h-16 w-auto" />
          <h1 className="mt-3 text-xl font-semibold text-surface-900">{t.title}</h1>
          <p className="mt-1 text-sm text-surface-600">{t.subtitle}</p>
        </div>

        {sessionEnded ? (
          <p
            role="status"
            className="mb-4 rounded-control border border-surface-900 bg-white px-3 py-2 text-center text-sm font-semibold text-surface-900"
          >
            {locale === "he"
              ? "החיבור שלך הסתיים. יש להתחבר מחדש."
              : "Your session has ended. Please sign in again."}
          </p>
        ) : null}

        {notice === "duplicate" ? (
          <p
            role="status"
            className="mb-4 rounded-control border border-surface-900 bg-white px-3 py-2 text-center text-sm text-surface-900"
          >
            {locale === "he"
              ? "כבר יש לך חשבון. התחברו עם האימייל (tauex) והסיסמה, ואז בתפריט המשתמש בחרו \"חיבור חשבון אוניברסיטאי\"."
              : "You already have an account. Sign in with your email (tauex) and password, then choose \"Connect university account\" in the user menu."}
          </p>
        ) : null}

        {UNIVERSITY_LOGIN_ENABLED ? (
          <div className="flex flex-col items-center gap-3">
            <Button
              type="button"
              onClick={() => void handleUniversity()}
              disabled={redirecting}
              className="w-full justify-center"
            >
              {redirecting ? (
                <Spinner size="sm" />
              ) : locale === "he" ? (
                "כניסה עם חשבון אוניברסיטאי"
              ) : (
                "Sign in with university account"
              )}
            </Button>
            <p className="text-center text-xs text-surface-500">
              {locale === "he"
                ? "חשבון אוניברסיטת תל אביב בלבד (tauex)"
                : "Tel Aviv University accounts only (tauex)"}
            </p>
            {universityError && (
              <p role="alert" className="text-center text-xs text-red-600">
                {universityError}
              </p>
            )}
            {!showPassword && (
              <button
                type="button"
                onClick={() => setShowPassword(true)}
                className="text-sm font-semibold text-surface-700 underline"
              >
                {locale === "he" ? "כניסה עם סיסמה" : "Sign in with password"}
              </button>
            )}
          </div>
        ) : null}

        {showPassword && (
        <>
        {UNIVERSITY_LOGIN_ENABLED && (
          <div className="my-5 flex items-center gap-3 text-xs text-surface-500">
            <span className="h-px flex-1 bg-surface-200" />
            {locale === "he" ? "או עם סיסמה" : "or with password"}
            <span className="h-px flex-1 bg-surface-200" />
          </div>
        )}
        <div className="flex flex-col gap-4">
          <Input
            label={locale === "he" ? "אימייל" : "Email"}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            autoFocus={!DEFAULT_EMAIL && !UNIVERSITY_LOGIN_ENABLED}
          />
          <Input
            label={locale === "he" ? "סיסמה" : "Password"}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error ?? undefined}
            disabled={submitting}
            autoFocus={Boolean(DEFAULT_EMAIL) && !UNIVERSITY_LOGIN_ENABLED}
          />
        </div>

        <div className="mt-5 flex flex-col gap-3">
          <div
            className="flex w-full items-center justify-between"
            // Physical sides: create left, forgot right (ignore page RTL).
            dir="ltr"
          >
            <Link
              to={locale === "en" ? "/en/register" : "/register"}
              className="text-sm font-semibold text-surface-700 underline"
            >
              {locale === "he" ? "יצירת חשבון" : "Create account"}
            </Link>
            <Link
              to={
                locale === "en"
                  ? "/en/auth/forgot-password"
                  : "/auth/forgot-password"
              }
              className="text-sm font-semibold text-surface-700 underline"
              dir={locale === "he" ? "rtl" : undefined}
            >
              {locale === "he" ? "שכחת סיסמה?" : "Forgot password?"}
            </Link>
          </div>
          <div className="flex w-full justify-center">
            <Button type="submit" disabled={submitting || !email || !password}>
              {submitting ? (
                <Spinner size="sm" />
              ) : locale === "he" ? (
                "כניסה"
              ) : (
                "Sign in"
              )}
            </Button>
          </div>
        </div>
        </>
        )}
      </form>
    </div>
  );
}
