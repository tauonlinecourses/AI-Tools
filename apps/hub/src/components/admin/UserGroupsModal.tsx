import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@workspace/ui";
import type { Locale } from "../../i18n";
import {
  ensureAdminInviteLink,
  moveUserToUniversityLogin,
  saveUserGroups,
  type AdminGroupRow,
  type AdminUserRow,
} from "../../lib/adminApi";
import { copy } from "./copy";
import { CopyIcon } from "./icons";

export function UserGroupsModal({
  locale,
  user,
  allGroups,
  onClose,
  onSaved,
}: {
  locale: Locale;
  user: AdminUserRow;
  allGroups: AdminGroupRow[];
  onClose: () => void;
  onSaved: (groups: AdminUserRow["groups"]) => void;
}) {
  const t = copy(locale);
  const [selected, setSelected] = useState<string[]>(
    user.groups.map((g) => g.id)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showInvite = user.status === "approved" && !user.passwordSet;
  const [inviteLink, setInviteLink] = useState<string | null>(
    showInvite ? user.inviteLink : null
  );
  const [loadingInvite, setLoadingInvite] = useState(
    showInvite && !user.inviteLink
  );
  const [copied, setCopied] = useState(false);
  const canMoveLogin = user.email.trim().toLowerCase().endsWith("@tauex.tau.ac.il");
  const [moving, setMoving] = useState(false);
  const [movedTo, setMovedTo] = useState<string | null>(null);

  async function moveLogin() {
    if (moving || !window.confirm(`${t.moveLoginConfirm}\n${user.email}`)) return;
    setMoving(true);
    setError(null);
    try {
      setMovedTo(await moveUserToUniversityLogin(user.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Move failed");
    } finally {
      setMoving(false);
    }
  }

  useEffect(() => {
    if (!showInvite || user.inviteLink) return;
    let cancelled = false;
    setLoadingInvite(true);
    void ensureAdminInviteLink(user.id)
      .then((link) => {
        if (!cancelled) setInviteLink(link);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Invite link failed");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInvite(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showInvite, user.id, user.inviteLink]);

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function copyLink() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      setError(inviteLink);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const groups = await saveUserGroups(user.id, selected);
      onSaved(groups);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        onSubmit={(e) => void onSubmit(e)}
        className="w-full max-w-md rounded-lg border border-surface-200 bg-white p-5 shadow-lg"
        dir={locale === "he" ? "rtl" : "ltr"}
      >
        <h2 className="text-lg font-semibold text-surface-900">{t.editUser}</h2>
        <p className="mt-1 truncate text-sm text-surface-500">{user.email}</p>
        <div className="mt-4 max-h-64 space-y-2 overflow-y-auto">
          {allGroups.map((g) => (
            <label
              key={g.id}
              className="flex items-center gap-2 text-sm text-surface-700"
            >
              <input
                type="checkbox"
                checked={selected.includes(g.id)}
                onChange={() => toggle(g.id)}
              />
              <span>{g.name}</span>
            </label>
          ))}
        </div>

        {showInvite && (
          <div className="mt-4 space-y-1.5 border-t border-surface-200 pt-4">
            <p className="text-xs font-semibold text-surface-500">
              {t.editInviteHint}
            </p>
            <label className="text-sm font-semibold text-surface-900">
              {t.inviteLinkLabel}
            </label>
            {loadingInvite ? (
              <p className="text-xs text-surface-400">{t.loadingInviteLink}</p>
            ) : inviteLink ? (
              <div className="flex items-stretch gap-2" dir="ltr">
                <input
                  type="text"
                  readOnly
                  value={inviteLink}
                  className="h-9 min-w-0 flex-1 truncate rounded-control border border-surface-200 bg-white px-3 text-xs text-surface-700"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0"
                  leftIcon={<CopyIcon />}
                  onClick={() => void copyLink()}
                  aria-label={copied ? t.linkCopied : t.copyLink}
                >
                  {copied ? t.linkCopied : t.copyLink}
                </Button>
              </div>
            ) : null}
          </div>
        )}

        {canMoveLogin && (
          <div className="mt-4 space-y-2 border-t border-surface-200 pt-4">
            <p className="text-xs text-surface-500">{t.moveLoginHint}</p>
            {movedTo ? (
              <p className="text-xs font-semibold text-surface-900">
                {t.moveLoginDone} <span dir="ltr">{movedTo}</span>
              </p>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={moving}
                onClick={() => void moveLogin()}
              >
                {t.moveLogin}
              </Button>
            )}
          </div>
        )}

        {error && <p className="mt-3 text-xs text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" loading={saving}>
            {t.save}
          </Button>
        </div>
      </form>
    </div>
  );
}
