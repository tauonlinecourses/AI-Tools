/// <reference types="node" />
/**
 * Outbound fetches for Drupal Helper's Page QA.
 *
 * - Only http(s).
 * - Refuses hosts that resolve to private, loopback or link-local addresses,
 *   checked again on every redirect.
 * - Manual redirects (max 5), per-request timeout, body size cap.
 * - No cookies or auth headers are ever sent.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const USER_AGENT = "DrupalHelperQA/1.0 (+page quality check)";

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

function ipv4Private(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** True for addresses the QA fetcher must never reach. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4Private(ip);
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return ipv4Private(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

export type HostCheck = (hostname: string) => Promise<void>;

/** Default host check: resolve and refuse private addresses. */
export const assertPublicHost: HostCheck = async (hostname) => {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new BlockedUrlError("blocked host");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new BlockedUrlError("blocked address");
    return;
  }
  const addrs = await lookup(host, { all: true, verbatim: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new BlockedUrlError("blocked address");
  }
};

export type SafeFetchOptions = {
  method?: "GET" | "HEAD";
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Extra rule for every URL in the chain (e.g. host allowlist). Throw BlockedUrlError to refuse. */
  allowUrl?: (url: URL) => void;
  hostCheck?: HostCheck;
  fetchImpl?: typeof fetch;
};

export type SafeFetchResult = {
  status: number;
  finalUrl: string;
  redirects: number;
  contentType: string;
  body: string;
  truncated: boolean;
};

async function readCapped(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      size = maxBytes;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(all), truncated };
}

export async function safeFetch(input: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const {
    method = "GET",
    timeoutMs = 8000,
    maxBytes = 2 * 1024 * 1024,
    maxRedirects = 5,
    allowUrl,
    hostCheck = assertPublicHost,
    fetchImpl = fetch,
  } = options;

  let url = new URL(input);
  let redirects = 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (;;) {
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new BlockedUrlError("unsupported protocol");
      if (url.username || url.password) throw new BlockedUrlError("credentials in url");
      allowUrl?.(url);
      await hostCheck(url.hostname);

      const res = await fetchImpl(url.toString(), {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: method === "HEAD" ? "*/*" : "text/html,application/xhtml+xml,*/*;q=0.8",
          "Accept-Language": "he,en;q=0.8",
        },
      });

      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => undefined);
        redirects += 1;
        if (redirects > maxRedirects) throw new Error("too many redirects");
        url = new URL(location, url);
        continue;
      }

      const contentType = res.headers.get("content-type") ?? "";
      let body = "";
      let truncated = false;
      if (method === "GET" && /text\/html|xhtml|text\/plain/i.test(contentType)) {
        ({ text: body, truncated } = await readCapped(res, maxBytes));
      } else {
        await res.body?.cancel().catch(() => undefined);
      }
      return { status: res.status, finalUrl: url.toString(), redirects, contentType, body, truncated };
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}
