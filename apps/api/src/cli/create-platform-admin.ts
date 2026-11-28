import { confirm, input, password } from "@inquirer/prompts";
import type { z } from "zod";

import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { logger } from "../infrastructure/logging/logger.js";
import {
  CompromisedPasswordError,
} from "../modules/auth/password/password.service.js";
import { passwordSchema } from "../modules/auth/password/password.schema.js";
import { PasswordScreeningUnavailableError } from "../modules/auth/password/compromised-password.service.js";
import { PlatformAdministratorAlreadyExistsError } from "../modules/platform-admins/platform-admin-bootstrap.repository.js";
import { platformAdminEmailSchema } from "../modules/platform-admins/platform-admin-bootstrap.schema.js";
import { platformAdminBootstrapService } from "../modules/platform-admins/platform-admin-bootstrap.service.js";

class BootstrapInputError extends Error {}

function validationMessage(result: z.ZodSafeParseResult<unknown>): true | string {
  return result.success
    ? true
    : (result.error.issues[0]?.message ?? "The value is invalid.");
}

async function run(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new BootstrapInputError("This command must run in an interactive terminal.");
  }

  if (process.argv.length > 2) {
    throw new BootstrapInputError(
      "This command accepts no arguments; credentials must be entered interactively.",
    );
  }

  const email = await input({
    message: "Platform administrator email:",
    validate: (value) => validationMessage(platformAdminEmailSchema.safeParse(value)),
  });
  const candidatePassword = await password({
    message: "Platform administrator password:",
    mask: "*",
    toggleMask: false,
    validate: (value) => validationMessage(passwordSchema.safeParse(value)),
  });
  const confirmation = await password({
    message: "Confirm password:",
    mask: "*",
    toggleMask: false,
  });

  if (candidatePassword !== confirmation) {
    throw new BootstrapInputError("The password confirmation does not match.");
  }

  const approved = await confirm({
    message: `Create the first platform administrator for ${email.trim().toLowerCase()}?`,
    default: false,
  });

  if (!approved) {
    process.stdout.write("No account was created.\n");
    return;
  }

  process.stdout.write("Checking the password and creating the account…\n");
  const result = await platformAdminBootstrapService.createFirst({
    email,
    password: candidatePassword,
  });

  process.stdout.write(
    [
      "Platform administrator created.",
      "",
      "One-time passkey bootstrap token (shown once):",
      result.bootstrapToken,
      "",
      `Expires: ${result.expiresAt.toISOString()}`,
      "Keep it private. It cannot authenticate normal API requests and will only enroll the first passkeys.",
      "",
    ].join("\n"),
  );
}

run()
  .finally(disconnectDatabase)
  .catch((error: unknown) => {
    if (
      error instanceof PlatformAdministratorAlreadyExistsError ||
      error instanceof CompromisedPasswordError ||
      error instanceof PasswordScreeningUnavailableError ||
      error instanceof BootstrapInputError
    ) {
      process.stderr.write(`${error.message}\n`);
    } else {
      logger.error({ err: error }, "Platform administrator bootstrap failed");
      process.stderr.write("The platform administrator could not be created.\n");
    }

    process.exitCode = 1;
  });
