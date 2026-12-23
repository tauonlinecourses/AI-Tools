import { describe, expect, it } from "vitest";
import { isUniversityEmail, toUniversityLoginEmail } from "./constants";

describe("toUniversityLoginEmail", () => {
  it("maps the staff domain to the login domain", () => {
    expect(toUniversityLoginEmail(" Dana@TAUEX.tau.ac.il ")).toBe("dana@mail.tau.ac.il");
  });

  it("keeps login-domain and other addresses, cleaned", () => {
    expect(toUniversityLoginEmail("dana@mail.tau.ac.il")).toBe("dana@mail.tau.ac.il");
    expect(toUniversityLoginEmail(" X@Gmail.com")).toBe("x@gmail.com");
  });

  it("does not treat look-alike domains as staff", () => {
    expect(toUniversityLoginEmail("x@eviltauex.tau.ac.il")).toBe("x@eviltauex.tau.ac.il");
    expect(toUniversityLoginEmail("x@tauex.tau.ac.il.evil.com")).toBe("x@tauex.tau.ac.il.evil.com");
  });
});

describe("isUniversityEmail", () => {
  it("accepts both TAU domains only", () => {
    expect(isUniversityEmail("a@tauex.tau.ac.il")).toBe(true);
    expect(isUniversityEmail("a@mail.tau.ac.il")).toBe(true);
    expect(isUniversityEmail("a@tau.ac.il")).toBe(false);
    expect(isUniversityEmail("a@mail.tau.ac.il.evil.com")).toBe(false);
    expect(isUniversityEmail("@mail.tau.ac.il")).toBe(false);
    expect(isUniversityEmail("a@gmail.com")).toBe(false);
  });
});
