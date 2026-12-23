import { describe, expect, it } from "vitest";
import { parseWhitelistEmails } from "./whitelist";

describe("parseWhitelistEmails", () => {
  it("splits pasted text and maps tauex to the login email", () => {
    expect(
      parseWhitelistEmails("Dana@tauex.tau.ac.il, avi@mail.tau.ac.il\nDANA@TAUEX.TAU.AC.IL ; x@gmail.com")
    ).toEqual(["dana@mail.tau.ac.il", "avi@mail.tau.ac.il", "x@gmail.com"]);
  });

  it("accepts a list and drops blanks", () => {
    expect(parseWhitelistEmails([" a@tauex.tau.ac.il ", ""])).toEqual(["a@mail.tau.ac.il"]);
  });
});
