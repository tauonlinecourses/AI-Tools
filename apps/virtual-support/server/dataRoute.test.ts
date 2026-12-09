import type { VercelRequest, VercelResponse } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_GENERIC_ERROR, DataActionError } from "./dataErrors";

vi.mock("@workspace/auth/server", () => ({
  AuthError: class AuthError extends Error {
    statusCode = 401;
  },
  requireToolAccessFromRequest: vi.fn(async () => ({ user: { id: "u1" } })),
}));

const runDataAction = vi.fn();
vi.mock("./dataHandler", () => ({
  runDataAction: (...args: unknown[]) => runDataAction(...args),
}));

const { default: handler } = await import("../api/data");

function call(body: unknown) {
  const res = {
    statusCode: 0,
    payload: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(value: unknown) {
      this.payload = value;
      return this;
    },
  };
  const req = { method: "POST", body, headers: {} };
  return handler(
    req as unknown as VercelRequest,
    res as unknown as VercelResponse
  ).then(() => res);
}

describe("/api/data error responses", () => {
  beforeEach(() => {
    runDataAction.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("shows input errors with their status", async () => {
    runDataAction.mockRejectedValue(new DataActionError("Title is required"));
    const res = await call({ action: "createDocument", payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.payload).toEqual({ error: "Title is required" });
  });

  it("hides database errors behind a plain message", async () => {
    runDataAction.mockRejectedValue(
      new Error('duplicate key value violates unique constraint "documents_pkey"')
    );
    const res = await call({ action: "createDocument", payload: {} });
    expect(res.statusCode).toBe(500);
    expect(res.payload).toEqual({ error: DATA_GENERIC_ERROR });
  });

  it("returns 400 for bad JSON and a missing action", async () => {
    expect((await call("{not json")).statusCode).toBe(400);
    expect((await call({ payload: {} })).statusCode).toBe(400);
    expect(runDataAction).not.toHaveBeenCalled();
  });
});
