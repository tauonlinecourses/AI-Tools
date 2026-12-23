import { beforeEach, describe, expect, it, vi } from "vitest";

type Identity = { provider: string; identity_data: { email?: string } };
type FakeUser = { id: string; email: string; identities: Identity[] };

const db = vi.hoisted(() => ({
  users: [] as FakeUser[],
  deleted: [] as string[],
  updates: [] as { id: string; attrs: Record<string, unknown> }[],
}));

const fakeClient = {
  auth: {
    admin: {
      getUserById: async (id: string) => ({
        data: { user: db.users.find((u) => u.id === id) ?? null },
        error: null,
      }),
      listUsers: async () => ({ data: { users: db.users }, error: null }),
      deleteUser: async (id: string) => {
        db.deleted.push(id);
        db.users = db.users.filter((u) => u.id !== id);
        return { error: null };
      },
      updateUserById: async (id: string, attrs: Record<string, unknown>) => {
        db.updates.push({ id, attrs });
        return { error: null };
      },
    },
  },
};

vi.mock("@workspace/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workspace/auth/server")>()),
  createPlatformServiceClient: () => fakeClient,
}));

const { finishUniversityLogin } = await import("./universityLogin");

const google = (email: string): Identity => ({ provider: "google", identity_data: { email } });
const password = (email: string): Identity => ({ provider: "email", identity_data: { email } });

beforeEach(() => {
  db.users = [];
  db.deleted = [];
  db.updates = [];
});

describe("finishUniversityLogin", () => {
  it("does nothing without a Google login", async () => {
    db.users.push({ id: "u1", email: "dana@tauex.tau.ac.il", identities: [password("dana@tauex.tau.ac.il")] });
    await expect(finishUniversityLogin({ userId: "u1" })).resolves.toEqual({ status: "none" });
  });

  it("moves a new Google account to the tauex email", async () => {
    db.users.push({ id: "new", email: "dana@mail.tau.ac.il", identities: [google("dana@mail.tau.ac.il")] });
    await expect(finishUniversityLogin({ userId: "new" })).resolves.toEqual({
      status: "renamed",
      email: "dana@tauex.tau.ac.il",
    });
    expect(db.updates).toEqual([
      { id: "new", attrs: { email: "dana@tauex.tau.ac.il", email_confirm: true } },
    ]);
  });

  it("removes a new Google account when an older account has the username", async () => {
    db.users.push({ id: "old", email: "dana@tauex.tau.ac.il", identities: [password("dana@tauex.tau.ac.il")] });
    db.users.push({ id: "new", email: "dana@mail.tau.ac.il", identities: [google("dana@mail.tau.ac.il")] });
    await expect(finishUniversityLogin({ userId: "new" })).resolves.toEqual({
      status: "duplicate",
      username: "dana",
    });
    expect(db.deleted).toEqual(["new"]);
    expect(db.updates).toEqual([]);
  });

  it("accepts a connected Google login with the same username", async () => {
    db.users.push({
      id: "old",
      email: "dana@tauex.tau.ac.il",
      identities: [password("dana@tauex.tau.ac.il"), google("dana@mail.tau.ac.il")],
    });
    await expect(finishUniversityLogin({ userId: "old" })).resolves.toEqual({ status: "ok" });
  });

  it("flags a connected Google login of another username", async () => {
    db.users.push({
      id: "old",
      email: "dana@tauex.tau.ac.il",
      identities: [password("dana@tauex.tau.ac.il"), google("avi@mail.tau.ac.il")],
    });
    await expect(finishUniversityLogin({ userId: "old" })).resolves.toEqual({
      status: "mismatch",
      googleEmail: "avi@mail.tau.ac.il",
    });
    expect(db.deleted).toEqual([]);
  });
});
