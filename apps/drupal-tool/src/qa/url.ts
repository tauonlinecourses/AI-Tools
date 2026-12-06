import { SITE_HOST, SITE_ORIGIN } from "./checklist";

export type ParsedPageUrl = { ok: true; url: string } | { ok: false; error: string };

/**
 * Turns what the user pasted into a page address on the site. Accepts a full
 * address, an address without `https://`, or a path like `/Peer_Viewing`.
 * The server checks the host again; this is for a clear message in the UI.
 */
export function parsePageUrl(input: string): ParsedPageUrl {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "יש להזין כתובת של עמוד." };

  let candidate = raw;
  if (candidate.startsWith("/")) candidate = SITE_ORIGIN + candidate;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = "https://" + candidate;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: "הכתובת לא תקינה." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "אפשר לבדוק רק כתובות אינטרנט (https)." };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== SITE_HOST) {
    return { ok: false, error: `אפשר לבדוק רק עמודים באתר ${SITE_HOST}.` };
  }
  url.protocol = "https:";
  url.hostname = SITE_HOST;
  url.hash = "";
  return { ok: true, url: url.toString() };
}

export function isInternalUrl(absolute: string): boolean {
  try {
    const host = new URL(absolute).hostname.toLowerCase().replace(/^www\./, "");
    return host === SITE_HOST;
  } catch {
    return false;
  }
}
