import { describe, expect, it } from "vitest";

import { passwordSchema } from "./password.schema.js";

describe("password schema", () => {
  it("accepts long passphrases and preserves whitespace exactly", () => {
    const password = "  correct horse battery staple  ";

    expect(passwordSchema.parse(password)).toBe(password);
  });

  it("counts Unicode code points rather than UTF-16 code units", () => {
    const fourteenCharacters = "😀".repeat(14);
    const fifteenCharacters = "😀".repeat(15);

    expect(passwordSchema.safeParse(fourteenCharacters).success).toBe(false);
    expect(passwordSchema.parse(fifteenCharacters)).toBe(fifteenCharacters);
  });

  it("rejects passwords beyond the explicit maximum without truncating", () => {
    const password = "x".repeat(129);

    expect(passwordSchema.safeParse(password).success).toBe(false);
  });
});
