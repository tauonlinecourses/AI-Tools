export type AccountStatus = "pending" | "approved" | "rejected";

export type AdminGroupSummary = {
  id: string;
  name: string;
  slug: string;
};

export type AdminUserRow = {
  id: string;
  email: string;
  displayName: string | null;
  status: AccountStatus;
  requestedGroupId: string | null;
  /** True once the user has a password (invite link no longer applies). */
  passwordSet: boolean;
  /** Durable hub invite URL when password is not set yet; otherwise null. */
  inviteLink: string | null;
  /** True once a university (Google) login is attached to the account. */
  universityConnected: boolean;
  groups: AdminGroupSummary[];
};

export type AdminGroupRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  toolIds: string[];
  memberCount: number;
};
