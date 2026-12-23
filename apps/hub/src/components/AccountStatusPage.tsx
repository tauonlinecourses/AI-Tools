import { useEffect, useState } from "react";
import { Button, Spinner } from "@workspace/ui";
import { usePlatformAuth } from "@workspace/auth/react";
import type { Locale } from "../i18n";
import { SoftPageBg } from "./SoftPageBg";
import {
  chooseRequestedTeam,
  fetchMyRequestedTeamId,
  fetchPublicGroups,
  type PublicGroup,
} from "../lib/registerApi";

/**
 * Lets a pending user with no requested team (first university login, not on
 * the whitelist) pick one, so the admin knows where they belong.
 */
function TeamPicker({ locale }: { locale: Locale }) {
  const [state, setState] = useState<"loading" | "pick" | "done" | "hidden">(
    "loading"
  );
  const [groups, setGroups] = useState<PublicGroup[]>([]);
  const [groupId, setGroupId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const t =
    locale === "he"
      ? {
          label: "לאיזה צוות להצטרף?",
          placeholder: "בחרו צוות",
          save: "שליחת בקשה",
          saved: "הבקשה נשלחה למנהל המערכת.",
        }
      : {
          label: "Which team are you in?",
          placeholder: "Select a team",
          save: "Send request",
          saved: "Your request was sent to the admin.",
        };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const current = await fetchMyRequestedTeamId();
        if (cancelled) return;
        if (current) {
          setState("hidden");
          return;
        }
        const next = await fetchPublicGroups();
        if (cancelled) return;
        setGroups(next);
        if (next.length === 1) setGroupId(next[0].id);
        setState("pick");
      } catch {
        // Not critical: the admin can still approve and choose teams.
        if (!cancelled) setState("hidden");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    if (!groupId || saving) return;
    setSaving(true);
    setError(null);
    try {
      await chooseRequestedTeam(groupId);
      setState("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  if (state === "hidden") return null;
  if (state === "loading") {
    return (
      <div className="mt-5 flex justify-center">
        <Spinner size="sm" />
      </div>
    );
  }
  if (state === "done") {
    return <p className="mt-5 text-sm font-semibold text-surface-900">{t.saved}</p>;
  }
  return (
    <div className="mt-5 flex flex-col gap-2 text-start">
      <label
        htmlFor="requested-team"
        className="text-sm font-semibold text-surface-900"
      >
        {t.label}
      </label>
      <select
        id="requested-team"
        className="h-9 rounded-control border border-surface-200 bg-white px-3 text-sm"
        value={groupId}
        onChange={(e) => setGroupId(e.target.value)}
        disabled={saving}
      >
        <option value="">{t.placeholder}</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-center">
        <Button type="button" onClick={() => void save()} disabled={!groupId || saving}>
          {saving ? <Spinner size="sm" /> : t.save}
        </Button>
      </div>
    </div>
  );
}

export function AccountStatusPage({
  locale,
  status,
}: {
  locale: Locale;
  status: "pending" | "rejected";
}) {
  const { signOut, user } = usePlatformAuth();
  const dir = locale === "he" ? "rtl" : "ltr";

  const copy =
    status === "pending"
      ? locale === "he"
        ? {
            title: "ממתין לאישור",
            body: "החשבון נוצר בהצלחה. מנהל המערכת צריך לאשר אותך לפני שתוכל להשתמש בכלים.",
            signOut: "התנתקות",
          }
        : {
            title: "Pending approval",
            body: "Your account was created. An admin must approve you before you can use the tools.",
            signOut: "Sign out",
          }
      : locale === "he"
        ? {
            title: "החשבון לא אושר",
            body: "בקשת ההרשמה שלך נדחתה. פנה למנהל המערכת אם מדובר בטעות.",
            signOut: "התנתקות",
          }
        : {
            title: "Account rejected",
            body: "Your registration was rejected. Contact an admin if this is a mistake.",
            signOut: "Sign out",
          };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center bg-white px-6 pb-24"
      dir={dir}
    >
      <SoftPageBg />
      <div className="relative z-10 w-full max-w-md rounded-lg border border-surface-200 bg-white/95 p-6 text-center shadow-[0_4px_6px_-4px_rgba(0,0,0,0.28)]">
        <img
          src="/logo-heb.png"
          alt="Feynman"
          className="mx-auto h-16 w-auto"
        />
        <h1 className="mt-4 text-xl font-semibold text-surface-900">
          {copy.title}
        </h1>
        {user?.email && (
          <p className="mt-1 text-sm text-surface-500" dir="ltr">
            {user.email.split("@")[0]}
          </p>
        )}
        <p className="mt-3 text-sm text-surface-600">{copy.body}</p>
        {status === "pending" && <TeamPicker locale={locale} />}
        <div className="mt-6 flex justify-center">
          <Button type="button" variant="secondary" onClick={() => void signOut()}>
            {copy.signOut}
          </Button>
        </div>
      </div>
    </div>
  );
}
