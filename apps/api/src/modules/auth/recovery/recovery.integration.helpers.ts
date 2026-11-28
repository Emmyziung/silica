import type { Prisma } from "../../../generated/prisma/client.js";
import { authenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { hashPassword } from "../password/password.service.js";
import { AdministratorRecoveryRepository } from "./administrator-recovery.repository.js";
import { AdministratorRecoveryService } from "./administrator-recovery.service.js";
import type { RecoveryEmailProof } from "./recovery-proof.schema.js";

export function administratorRecoveryFor(transaction: Prisma.TransactionClient) {
  return new AdministratorRecoveryService({
    repository: new AdministratorRecoveryRepository((_schoolId, operation) => operation(transaction)),
    challenges: authenticationChallengeService,
    acceptPassword: async (password) => String(password),
    hashPassword,
  });
}

export async function issueRecoveryEmailProof(
  transaction: Prisma.TransactionClient,
  user: { id: string; schoolId: string | null; normalizedEmail: string },
): Promise<RecoveryEmailProof> {
  const flow = await authenticationFlowService.issue({
    userId: user.id, schoolId: user.schoolId, purpose: "ACCOUNT_RECOVERY",
  }, transaction);
  const challenge = await authenticationChallengeService.issueToken({
    flowId: flow.id, flowExpiresAt: flow.expiresAt, userId: user.id, schoolId: user.schoolId,
    purpose: "PASSWORD_RECOVERY", target: user.normalizedEmail,
  }, transaction);
  return { flowId: flow.id, flowToken: flow.token, challengeId: challenge.id, challengeSecret: challenge.secret };
}
