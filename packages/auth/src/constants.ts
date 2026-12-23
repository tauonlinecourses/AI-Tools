/**
 * Canonical slug of the platform admin group (full hub tool access + admin UI).
 * Prefer this stable form — the legacy display-like slug is broken by hub
 * `slugify` when the group is edited in Admin UI.
 */
export const ADMIN_GROUP_SLUG = "admin-all-tools";

/** Pre-normalization slug (spaces/parens). Still recognized for membership checks. */
export const ADMIN_GROUP_SLUG_LEGACY = "Admin (all tools)";

export const ADMIN_GROUP_SLUGS = [
  ADMIN_GROUP_SLUG,
  ADMIN_GROUP_SLUG_LEGACY,
] as const;

/** Tool ids allowed in `group_tools.tool_id` (matches DB check constraint). */
export const PLATFORM_TOOL_IDS = [
  "video-curator",
  "course-builder",
  "mbz-explorer",
  "tau-support",
  "virtual-support",
  "tool-starter",
  "dictionary-tool",
  "video-transcriber",
  "drupal-tool",
] as const;

export type PlatformToolId = (typeof PLATFORM_TOOL_IDS)[number];

export function isPlatformToolId(value: string): value is PlatformToolId {
  return (PLATFORM_TOOL_IDS as readonly string[]).includes(value);
}

export type AccountStatus = "pending" | "approved" | "rejected";

/**
 * The one rule for reading a profile status. A missing or unrecognized value
 * counts as pending, so an unknown account never gets access by default.
 */
export function normalizeAccountStatus(value: unknown): AccountStatus {
  return value === "approved" || value === "rejected" ? value : "pending";
}

export function isAdminGroupSlug(slug: string): boolean {
  return (ADMIN_GROUP_SLUGS as readonly string[]).includes(slug);
}

export function isAdminFromGroups(
  groups: ReadonlyArray<{ slug: string }>
): boolean {
  return groups.some((g) => isAdminGroupSlug(g.slug));
}

/** Google Workspace domain that hands sign-in to TAU's own login page. */
export const UNIVERSITY_LOGIN_DOMAIN = "mail.tau.ac.il";

/** Staff address domain people know themselves by; same username as the login domain. */
export const UNIVERSITY_STAFF_DOMAIN = "tauex.tau.ac.il";

/**
 * The login email for an address: `x@tauex.tau.ac.il` becomes
 * `x@mail.tau.ac.il` (same person, same username). Other addresses are only
 * trimmed and lower-cased.
 */
export function toUniversityLoginEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  const at = clean.lastIndexOf("@");
  if (at < 0) return clean;
  const domain = clean.slice(at + 1);
  if (domain !== UNIVERSITY_STAFF_DOMAIN) return clean;
  return `${clean.slice(0, at)}@${UNIVERSITY_LOGIN_DOMAIN}`;
}

/** True for a TAU address that can sign in (either domain above). */
export function isUniversityEmail(email: string): boolean {
  const login = toUniversityLoginEmail(email);
  const at = login.lastIndexOf("@");
  return at > 0 && login.slice(at + 1) === UNIVERSITY_LOGIN_DOMAIN;
}
