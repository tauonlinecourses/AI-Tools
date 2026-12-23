import { describe, expect, it } from "vitest";
import { withoutHash } from "./client";

describe("withoutHash", () => {
  it("drops a bare trailing # (caused ##access_token and a failed login)", () => {
    expect(withoutHash("http://localhost:5173/#")).toBe("http://localhost:5173/");
  });

  it("drops a leftover login fragment but keeps path and query", () => {
    expect(
      withoutHash("https://hub.example/en?returnUrl=https%3A%2F%2Ftool.example#access_token=x")
    ).toBe("https://hub.example/en?returnUrl=https%3A%2F%2Ftool.example");
  });

  it("keeps a URL without #", () => {
    expect(withoutHash("https://hub.example/admin")).toBe("https://hub.example/admin");
  });
});
