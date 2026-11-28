import type { Prisma } from "../../generated/prisma/client.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { authenticationChallengeService } from "../auth/challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { applyPasswordReset } from "../auth/recovery/password-reset.write.js";

interface PlatformAdminRecoveryInput {
  email: string;
  passwordHash: string;
  operator: string;
  incidentReference: string;
}

export class PlatformAdminRecoveryDeniedError extends Error {
  constructor() {
    super("No active platform administrator matches that email address.");
    this.name = "PlatformAdminRecoveryDeniedError";
  }
}

export function recoverPlatformAdministrator(input: PlatformAdminRecoveryInput) {
  return managementDatabase.$transaction((transaction) => persistPlatformAdministratorRecovery(transaction, input));
}

export async function persistPlatformAdministratorRecovery(
  transaction: Prisma.TransactionClient,
  input: PlatformAdminRecoveryInput,
) {
  const [user] = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "users"
     WHERE "normalized_email" = ${input.email}
       AND "school_id" IS NULL AND "role" = 'PLATFORM_ADMIN' AND "status" = 'ACTIVE'
       AND "email_verified_at" IS NOT NULL
     FOR UPDATE
  `;
  if (!user) throw new PlatformAdminRecoveryDeniedError();

  const subject = { userId: user.id, schoolId: null };
  await applyPasswordReset(transaction, subject, input.passwordHash, "OPERATOR");
  const passkeys = await transaction.passkeyCredential.deleteMany({ where: subject });
  const recoveryCodes = await transaction.recoveryCode.deleteMany({ where: subject });

  const flow = await authenticationFlowService.issue({
    ...subject,
    purpose: "PLATFORM_BOOTSTRAP",
    passwordAuthenticatedAt: new Date(),
  }, transaction);
  await transaction.authenticationFlow.update({
    where: { id: flow.id }, data: { requiresFreshLogin: true },
  });
  const challenge = await authenticationChallengeService.issueToken({
    ...subject, flowId: flow.id, flowExpiresAt: flow.expiresAt,
    purpose: "PLATFORM_BOOTSTRAP", target: input.email,
  }, transaction);

  await transaction.securityEvent.create({ data: {
    subjectUserId: user.id,
    eventType: "platform_admin.operator_recovery_started",
    outcome: "SUCCESS",
    metadata: {
      operator: input.operator,
      incidentReference: input.incidentReference,
      revokedPasskeys: passkeys.count,
      revokedRecoveryCodes: recoveryCodes.count,
    },
  } });

  return { bootstrapToken: [flow.id, flow.token, challenge.id, challenge.secret].join("."), expiresAt: flow.expiresAt };
}
