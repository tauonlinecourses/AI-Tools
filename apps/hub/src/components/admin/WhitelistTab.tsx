import { useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Spinner } from "@workspace/ui";
import type { Locale } from "../../i18n";
import {
  addAllowedEmails,
  fetchAllowedEmails,
  removeAllowedEmail,
  type AdminGroupRow,
  type AllowedEmailRow,
} from "../../lib/adminApi";
import { copy } from "./copy";

/**
 * Whitelist for university login: people listed here are approved, with
 * their teams, the first time they sign in. Admins type `tauex` addresses.
 */
export function WhitelistTab({
  locale,
  groups,
}: {
  locale: Locale;
  groups: AdminGroupRow[];
}) {
  const t = copy(locale);
  const [entries, setEntries] = useState<AllowedEmailRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [emails, setEmails] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    try {
      setEntries(await fetchAllowedEmails());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function toggle(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { added } = await addAllowedEmails({ emails, groupIds: selected });
      setNotice(`${t.whitelistAdded}: ${added.length}`);
      setEmails("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Add failed");
    } finally {
      setSaving(false);
    }
  }

  async function onRemove(entry: AllowedEmailRow) {
    if (!window.confirm(`${t.whitelistRemoveConfirm}\n${entry.username}`)) return;
    setBusyEmail(entry.email);
    setError(null);
    setNotice(null);
    try {
      await removeAllowedEmail(entry.email);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Remove failed");
    } finally {
      setBusyEmail(null);
    }
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      <form
        onSubmit={(e) => void onAdd(e)}
        className="flex flex-col gap-4 border border-surface-200 bg-white p-4"
      >
        <p className="text-sm text-surface-600">{t.whitelistHint}</p>
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="whitelist-emails"
            className="text-sm font-semibold text-surface-900"
          >
            {t.whitelistEmails}
          </label>
          <textarea
            id="whitelist-emails"
            dir="ltr"
            rows={3}
            className="rounded-control border border-surface-200 bg-white px-3 py-2 text-sm"
            placeholder="name@tauex.tau.ac.il"
            value={emails}
            onChange={(e) => setEmails(e.target.value)}
            disabled={saving}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-surface-900">{t.groups}</span>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {groups.map((g) => (
              <label
                key={g.id}
                className="flex items-center gap-2 text-sm text-surface-700"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(g.id)}
                  onChange={() => toggle(g.id)}
                  disabled={saving}
                />
                <span>{g.name}</span>
              </label>
            ))}
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {notice && <p className="text-sm font-semibold text-surface-900">{notice}</p>}
        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={saving || !emails.trim() || selected.length === 0}
          >
            {saving ? <Spinner size="sm" /> : t.whitelistAdd}
          </Button>
        </div>
      </form>

      {loading ? (
        <div className="flex justify-center">
          <Spinner />
        </div>
      ) : entries.length === 0 ? (
        <p className="text-sm text-surface-500">{t.whitelistEmpty}</p>
      ) : (
        <div className="overflow-x-auto border border-surface-200 bg-white">
          <table className="w-full min-w-[36rem] text-center text-sm">
            <thead className="border-b border-surface-200 bg-surface-50 text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3 font-semibold">{t.whitelistUser}</th>
                <th className="px-4 py-3 font-semibold">{t.groups}</th>
                <th className="px-4 py-3 font-semibold">{t.status}</th>
                <th className="px-4 py-3 font-semibold">{t.actions}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr
                  key={entry.email}
                  className="border-b border-surface-100 last:border-0"
                >
                  <td className="px-4 py-3 font-medium text-surface-900" dir="ltr">
                    {entry.username}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-center gap-1">
                      {entry.groups.length === 0 ? (
                        <span className="text-surface-400">—</span>
                      ) : (
                        entry.groups.map((g) => (
                          <Badge key={g.id} size="sm">
                            {g.name}
                          </Badge>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-surface-600">
                    {entry.claimed ? t.whitelistClaimed : t.whitelistWaiting}
                  </td>
                  <td className="px-4 py-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busyEmail === entry.email}
                      onClick={() => void onRemove(entry)}
                    >
                      {t.remove}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
