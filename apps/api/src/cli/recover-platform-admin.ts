import { userInfo } from "node:os";

import { input, password } from "@inquirer/prompts";

import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { PasswordScreeningUnavailableError } from "../modules/auth/password/compromised-password.service.js";
import { passwordSchema } from "../modules/auth/password/password.schema.js";
import { CompromisedPasswordError } from "../modules/auth/password/password.service.js";
import { platformAdminEmailSchema } from "../modules/platform-admins/platform-admin-bootstrap.schema.js";
import { PlatformAdminRecoveryDeniedError } from "../modules/platform-admins/platform-admin-recovery.repository.js";
import { recoveryIncidentReferenceSchema } from "../modules/platform-admins/platform-admin-recovery.schema.js";
import { startPlatformAdministratorRecovery } from "../modules/platform-admins/platform-admin-recovery.service.js";

async function run(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2) {
    process.stderr.write("Run this command interactively in a private terminal without arguments.\n");
    process.exitCode = 1;
    return;
  }

  const email = platformAdminEmailSchema.parse(await input({
    message: "Platform administrator email:",
    validate: (value) => platformAdminEmailSchema.safeParse(value).success || "Enter the platform administrator's email address.",
  }));
  const incidentReference = recoveryIncidentReferenceSchema.parse(await input({
    message: "Approved recovery incident reference:",
    validate: (value) => recoveryIncidentReferenceSchema.safeParse(value).success || "Enter the incident reference with no spaces.",
  }));
  const confirmation = await input({ message: `This revokes all sessions and MFA credentials. Type ${email} to continue:` });
  if (confirmation !== email) {
    process.stderr.write("Recovery canceled. No account changes were made.\n");
    process.exitCode = 1;
    return;
  }

  const replacement = await password({
    message: "New password:", mask: "*", toggleMask: false,
    validate: (value) => passwordSchema.safeParse(value).success || "Enter a password of 15 to 128 characters.",
  });
  const repeated = await password({ message: "Confirm new password:", mask: "*", toggleMask: false });
  if (replacement !== repeated) {
    process.stderr.write("The password confirmation did not match.\n");
    process.exitCode = 1;
    return;
  }

  const result = await startPlatformAdministratorRecovery({
    email, incidentReference, operator: userInfo().username, password: replacement,
  });
  process.stdout.write([
    "Password reset. Previous sessions, challenges, passkeys, and recovery codes are revoked.",
    "One-time passkey enrollment token (shown once):",
    result.bootstrapToken,
    `Expires ${result.expiresAt.toISOString()}. Enroll two new passkeys, then sign in with the new password and a passkey.`,
    "",
  ].join("\n"));
}

run().finally(disconnectDatabase).catch((error: unknown) => {
  const message = error instanceof PlatformAdminRecoveryDeniedError ||
    error instanceof CompromisedPasswordError || error instanceof PasswordScreeningUnavailableError
    ? error.message
    : "Platform administrator recovery could not be completed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
