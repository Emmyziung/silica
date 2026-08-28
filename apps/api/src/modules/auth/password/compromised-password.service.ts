import { createHash } from "node:crypto";

const PWNED_PASSWORDS_RANGE_ORIGIN = "https://api.pwnedpasswords.com";
const MAXIMUM_RANGE_RESPONSE_BYTES = 100_000;

export class PasswordScreeningUnavailableError extends Error {
  constructor() {
    super("Compromised-password screening is temporarily unavailable.");
    this.name = "PasswordScreeningUnavailableError";
  }
}

export interface CompromisedPasswordChecker {
  isCompromised(password: string): Promise<boolean>;
}

export class PwnedPasswordsChecker implements CompromisedPasswordChecker {
  constructor(
    private readonly fetchImplementation: typeof fetch = fetch,
    private readonly timeoutMilliseconds = 5_000,
  ) {}

  async isCompromised(password: string): Promise<boolean> {
    const sha1 = createHash("sha1")
      .update(password, "utf8")
      .digest("hex")
      .toUpperCase();
    const prefix = sha1.slice(0, 5);
    const expectedSuffix = sha1.slice(5);

    let response: Response;

    try {
      response = await this.fetchImplementation(
        `${PWNED_PASSWORDS_RANGE_ORIGIN}/range/${prefix}`,
        {
          headers: {
            "Add-Padding": "true",
            "User-Agent": "silica-school-saas-password-screening/1.0",
          },
          signal: AbortSignal.timeout(this.timeoutMilliseconds),
        },
      );
    } catch {
      throw new PasswordScreeningUnavailableError();
    }

    if (!response.ok) {
      throw new PasswordScreeningUnavailableError();
    }

    const responseBody = await response.text();

    if (Buffer.byteLength(responseBody, "utf8") > MAXIMUM_RANGE_RESPONSE_BYTES) {
      throw new PasswordScreeningUnavailableError();
    }

    return responseBody.split(/\r?\n/u).some((line) => {
      const separatorIndex = line.indexOf(":");

      if (separatorIndex === -1) {
        return false;
      }

      const suffix = line.slice(0, separatorIndex).toUpperCase();
      const prevalence = Number.parseInt(line.slice(separatorIndex + 1), 10);

      return suffix === expectedSuffix && prevalence > 0;
    });
  }
}

export const compromisedPasswordChecker = new PwnedPasswordsChecker();
