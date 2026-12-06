import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  profiles: [] as Row[],
  users: [] as { id: string; email: string }[],
  updatePasswordFails: false,
}));

function fakeTable() {
  const filters: ((row: Row) => boolean)[] = [];
  let op: "select" | "update" = "select";
  let patch: Row = {};

  const matching = () => db.profiles.filter((r) => filters.every((f) => f(r)));

  async function run() {
    if (op === "update") {
      const rows = matching();
      rows.forEach((r) => Object.assign(r, patch));
      return { data: rows, error: null };
    }
    return { data: matching(), error: null };
  }

  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push((r) => r[column] === value);
      return query;
    },
    is: (column: string, value: null) => {
      filters.push((r) => r[column] == null);
      void value;
      return query;
    },
    update: (next: Row) => {
      op = "update";
      patch = next;
      return query;
    },
    maybeSingle: async () => {
      const { data, error } = await run();
      return { data: data[0] ?? null, error };
    },
    then: <T>(resolve: (value: Awaited<ReturnType<typeof run>>) => T) =>
      run().then(resolve),
  };
  return query;
}

vi.mock("@workspace/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/auth/server")>()),
  createPlatformServiceClient: () => ({
    from: () => fakeTable(),
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: db.users.find((u) => u.id === id) ?? null },
          error: null,
        }),
        updateUserById: async (id: string) => {
          if (db.updatePasswordFails) {
            return { data: { user: null }, error: { message: "pw failed" } };
          }
          return {
            data: { user: db.users.find((u) => u.id === id) ?? null },
            error: null,
          };
        },
      },
    },
  }),
}));

const {
  assignInviteToken,
  peekInviteToken,
  setPasswordWithInviteToken,
  markInvitePasswordSet,
  durableInviteLink,
  ensureUserInviteLink,
} = await import("./inviteTokens");

beforeEach(() => {
  db.profiles = [];
  db.users = [];
  db.updatePasswordFails = false;
});

describe("durableInviteLink", () => {
  it("puts the token on the set-password URL", () => {
    const link = durableInviteLink("abc123", "https://hub.example/auth/set-password");
    expect(link).toContain("invite=abc123");
    expect(link.startsWith("https://hub.example/auth/set-password")).toBe(true);
  });
});

describe("peekInviteToken", () => {
  it("returns the email for a pending invite", async () => {
    db.users.push({ id: "u1", email: "a@example.test" });
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "a".repeat(32),
      password_set_at: null,
    });
    await expect(peekInviteToken("a".repeat(32))).resolves.toEqual({
      email: "a@example.test",
    });
  });

  it("rejects after the password was set", async () => {
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "a".repeat(32),
      password_set_at: "2026-01-01T00:00:00Z",
    });
    await expect(peekInviteToken("a".repeat(32))).rejects.toMatchObject({
      statusCode: 410,
    });
  });
});

describe("setPasswordWithInviteToken", () => {
  it("sets the password and clears the invite token", async () => {
    db.users.push({ id: "u1", email: "a@example.test" });
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "a".repeat(32),
      password_set_at: null,
    });
    await expect(
      setPasswordWithInviteToken({
        token: "a".repeat(32),
        password: "secret1",
      })
    ).resolves.toEqual({ email: "a@example.test" });
    expect(db.profiles[0].invite_token).toBeNull();
    expect(db.profiles[0].password_set_at).toBeTruthy();
  });

  it("rejects a second use of the same token", async () => {
    db.users.push({ id: "u1", email: "a@example.test" });
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "a".repeat(32),
      password_set_at: null,
    });
    await setPasswordWithInviteToken({
      token: "a".repeat(32),
      password: "secret1",
    });
    await expect(
      setPasswordWithInviteToken({
        token: "a".repeat(32),
        password: "secret2",
      })
    ).rejects.toMatchObject({ statusCode: 410 });
  });
});

describe("assign + mark password set", () => {
  it("stores a token and clears it when the password is set", async () => {
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: null,
      password_set_at: null,
    });
    const token = await assignInviteToken("u1");
    expect(token.length).toBe(64);
    expect(db.profiles[0].invite_token).toBe(token);

    await markInvitePasswordSet("u1");
    expect(db.profiles[0].invite_token).toBeNull();
    expect(db.profiles[0].password_set_at).toBeTruthy();
  });
});

describe("ensureUserInviteLink", () => {
  it("reuses an existing token for an approved user without a password", async () => {
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "b".repeat(32),
      password_set_at: null,
    });
    const link = await ensureUserInviteLink("u1", "https://hub.example/auth/set-password");
    expect(link).toContain("invite=" + "b".repeat(32));
  });

  it("refuses users who already set a password", async () => {
    db.profiles.push({
      id: "u1",
      status: "approved",
      invite_token: "b".repeat(32),
      password_set_at: "2026-01-01T00:00:00Z",
    });
    await expect(ensureUserInviteLink("u1")).rejects.toMatchObject({
      statusCode: 409,
    });
  });
});
