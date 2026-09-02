import { describe, expect, it } from "vitest";

import { readCookie } from "./cookies.js";

function requestWithCookie(cookie: string | undefined) {
  return { headers: { cookie } } as Parameters<typeof readCookie>[0];
}

describe("strict cookie extraction", () => {
  it("reads one exact cookie without decoding attacker-controlled syntax", () => {
    expect(
      readCookie(requestWithCookie("first=one; silica.sid=token-value"), "silica.sid"),
    ).toBe("token-value");
  });

  it("rejects duplicate cookie names and forbidden characters", () => {
    expect(
      readCookie(
        requestWithCookie("silica.sid=first; silica.sid=second"),
        "silica.sid",
      ),
    ).toBeUndefined();
    expect(
      readCookie(requestWithCookie("silica.sid=invalid value"), "silica.sid"),
    ).toBeUndefined();
  });
});
