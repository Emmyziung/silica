import { createHash } from "node:crypto";

const PWNED_PASSWORDS_RANGE_ORIGIN = "https://api.pwnedpasswords.com";
const MAXIMUM_RANGE_RESPONSE_BYTES = 100_000;
const PWNED_PASSWORD_RECORD_PATTERN = /^[0-9A-F]{35}:\d+$/u;

async function readBoundedResponse(response: Response): Promise<string> {
  const declaredLength = Number.parseInt(
    response.headers.get("content-length") ?? "0",
    10,
  );

  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAXIMUM_RANGE_RESPONSE_BYTES
  ) {
    throw new PasswordScreeningUnavailableError();
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let responseBody = "";
  let receivedBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      receivedBytes += value.byteLength;

      if (receivedBytes > MAXIMUM_RANGE_RESPONSE_BYTES) {
        await reader.cancel();
        throw new PasswordScreeningUnavailableError();
      }

      responseBody += decoder.decode(value, { stream: true });
    }

    return responseBody + decoder.decode();
  } catch (error: unknown) {
    if (error instanceof PasswordScreeningUnavailableError) {
      throw error;
    }

    throw new PasswordScreeningUnavailableError();
  } finally {
    reader.releaseLock();
  }
}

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

    const responseBody = await readBoundedResponse(response);

    return responseBody.split(/\r?\n/u).some((line) => {
      const normalizedLine = line.toUpperCase();

      if (!PWNED_PASSWORD_RECORD_PATTERN.test(normalizedLine)) {
        return false;
      }

      const separatorIndex = normalizedLine.indexOf(":");

      const suffix = normalizedLine.slice(0, separatorIndex);
      const prevalence = Number.parseInt(
        normalizedLine.slice(separatorIndex + 1),
        10,
      );

      return suffix === expectedSuffix && prevalence > 0;
    });
  }
}

export const compromisedPasswordChecker = new PwnedPasswordsChecker();
