import { hash, verify } from "@node-rs/argon2";

import type { CompromisedPasswordChecker } from "./compromised-password.service.js";
import { compromisedPasswordChecker } from "./compromised-password.service.js";
import {
  DUMMY_PASSWORD_HASH,
  PASSWORD_HASH_OPTIONS,
} from "./password.constants.js";
import { parsePassword } from "./password.schema.js";

export class CompromisedPasswordError extends Error {
  constructor() {
    super("That password is known to be compromised and cannot be used.");
    this.name = "CompromisedPasswordError";
  }
}

export async function assertPasswordIsAcceptable(
  candidate: unknown,
  checker: CompromisedPasswordChecker = compromisedPasswordChecker,
): Promise<string> {
  const password = parsePassword(candidate);

  if (await checker.isCompromised(password)) {
    throw new CompromisedPasswordError();
  }

  return password;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, PASSWORD_HASH_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  candidate: string,
): Promise<boolean> {
  try {
    return await verify(passwordHash, candidate);
  } catch {
    return false;
  }
}

export async function verifyPasswordOrDummy(
  passwordHash: string | null | undefined,
  candidate: string,
): Promise<boolean> {
  const verified = await verifyPassword(
    passwordHash ?? DUMMY_PASSWORD_HASH,
    candidate,
  );

  return passwordHash ? verified : false;
}

export type PasswordVerificationResult =
  | { replacementHash: null; verified: false }
  | { replacementHash: string | null; verified: true };

export async function verifyPasswordAndUpgrade(
  passwordHash: string | null | undefined,
  candidate: string,
): Promise<PasswordVerificationResult> {
  const verified = await verifyPasswordOrDummy(passwordHash, candidate);

  if (!verified || !passwordHash) {
    return { replacementHash: null, verified: false };
  }

  return {
    replacementHash: passwordHashNeedsUpgrade(passwordHash)
      ? await hashPassword(candidate)
      : null,
    verified: true,
  };
}

export function passwordHashNeedsUpgrade(passwordHash: string): boolean {
  const parameters = passwordHash.match(
    /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$/u,
  );

  if (!parameters) {
    return true;
  }

  const encodedHash = passwordHash.split("$")[5];
  const outputLength = encodedHash
    ? Buffer.from(encodedHash, "base64").length
    : 0;

  return (
    Number(parameters[1]) < PASSWORD_HASH_OPTIONS.memoryCost ||
    Number(parameters[2]) < PASSWORD_HASH_OPTIONS.timeCost ||
    Number(parameters[3]) < PASSWORD_HASH_OPTIONS.parallelism ||
    outputLength < PASSWORD_HASH_OPTIONS.outputLen
  );
}
