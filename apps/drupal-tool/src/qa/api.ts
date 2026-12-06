/** Calls the hub route `/api/drupal-qa` with the Platform session. */

import { authFetch } from "@workspace/auth/client";
import type { FetchedPage, LinkCheckResult, LinkVerdict, ProofreadIssue, SpecRequirement } from "./types";

export class QaApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "QaApiError";
    this.status = status;
  }
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await authFetch("/api/drupal-qa", { method: "POST", body: JSON.stringify(body) });
  } catch {
    throw new QaApiError("אין חיבור לשרת. בדקו את החיבור ונסו שוב.", 0);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) {
    const fallback = res.status === 404 ? "שרת הבדיקה לא זמין. פתחו את הכלי דרך הרכזת." : "הבדיקה נכשלה.";
    throw new QaApiError(data?.error || fallback, res.status);
  }
  return data;
}

export function fetchPage(url: string) {
  return call<FetchedPage & { truncated: boolean }>({ action: "fetch-page", url });
}

export function checkLinks(links: string[]) {
  return call<{ results: LinkCheckResult[] }>({ action: "check-links", links });
}

export function proofread(blocks: { id: string; text: string }[], spellings: { wrong: string; right: string }[]) {
  return call<{ issues: ProofreadIssue[] }>({ action: "proofread", blocks, spellings });
}

export function linkMatch(
  pairs: { id: string; linkText: string; context: string; targetTitle: string; targetH1: string }[],
) {
  return call<{ verdicts: LinkVerdict[] }>({ action: "link-match", pairs });
}

export function specCompare(spec: string, page: Record<string, unknown>) {
  return call<{ requirements: SpecRequirement[] }>({ action: "spec-compare", spec, page });
}
