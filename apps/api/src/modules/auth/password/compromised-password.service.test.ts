import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  PasswordScreeningUnavailableError,
  PwnedPasswordsChecker,
} from "./compromised-password.service.js";

function sha1Parts(password: string) {
  const digest = createHash("sha1")
    .update(password, "utf8")
    .digest("hex")
    .toUpperCase();

  return { prefix: digest.slice(0, 5), suffix: digest.slice(5) };
}

describe("Pwned Passwords checker", () => {
  it("sends only the SHA-1 prefix and recognizes a compromised password", async () => {
    const password = "known-compromised-password";
    const { prefix, suffix } = sha1Parts(password);
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(`${suffix}:42\r\n${"A".repeat(35)}:0\r\n`, {
        status: 200,
      }),
    );
    const checker = new PwnedPasswordsChecker(fetchImplementation);

    await expect(checker.isCompromised(password)).resolves.toBe(true);
    expect(fetchImplementation).toHaveBeenCalledOnce();

    const [url, options] = fetchImplementation.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${prefix}`);
    expect(String(url)).not.toContain(password);
    expect(options?.headers).toMatchObject({ "Add-Padding": "true" });
  });

  it("ignores padded zero-prevalence results", async () => {
    const password = "not-present-in-this-mocked-range";
    const { suffix } = sha1Parts(password);
    const checker = new PwnedPasswordsChecker(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(`${suffix}:0\r\n${"B".repeat(35)}:12\r\n`, {
          status: 200,
        }),
      ),
    );

    await expect(checker.isCompromised(password)).resolves.toBe(false);
  });

  it("fails closed when screening is unavailable", async () => {
    const checker = new PwnedPasswordsChecker(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("upstream failure", { status: 503 }),
      ),
    );

    await expect(checker.isCompromised("a sufficiently long password")).rejects.toBeInstanceOf(
      PasswordScreeningUnavailableError,
    );
  });

  it("rejects oversized upstream responses before or during reading", async () => {
    const declaredOversize = new PwnedPasswordsChecker(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("small body", {
          headers: { "content-length": "100001" },
          status: 200,
        }),
      ),
    );
    const actualOversize = new PwnedPasswordsChecker(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("A".repeat(100_001), { status: 200 }),
      ),
    );

    await expect(
      declaredOversize.isCompromised("a sufficiently long password"),
    ).rejects.toBeInstanceOf(PasswordScreeningUnavailableError);
    await expect(
      actualOversize.isCompromised("a sufficiently long password"),
    ).rejects.toBeInstanceOf(PasswordScreeningUnavailableError);
  });
});
