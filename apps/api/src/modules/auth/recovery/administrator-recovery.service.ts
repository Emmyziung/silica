import type { Prisma } from "../../../generated/prisma/client.js";
import { UserRole } from "../../../generated/prisma/enums.js";
import { authenticationChallengeService, type AuthenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { issuePasskeyAssertionOptions, verifyPasskeyAssertion } from "../passkeys/passkey-authentication.proof.js";
import { assertPasswordIsAcceptable, hashPassword } from "../password/password.service.js";
import { consumeRecoveryCode } from "../recovery-codes/recovery-code.repository.js";
import { verifyLockedTotp } from "../totp/totp.proof.js";
import { lockTotpCredential } from "../totp/totp.repository.js";
import { administratorRecoveryRepository, recordRecoveryFactorRejection, type AdministratorRecoveryRepository } from "./administrator-recovery.repository.js";
import { applyPasswordReset } from "./password-reset.write.js";
import { administratorResetSchema, recoveryEmailProofSchema, type AdminRecoveryFactor, type RecoveryEmailProof } from "./recovery-proof.schema.js";
import type { RecoverySubject } from "./recovery-subject.repository.js";
import { InvalidPasswordResetError } from "./recovery.errors.js";

interface AdministratorRecoveryDependencies {
  repository: Pick<AdministratorRecoveryRepository, "withAdministrator">;
  challenges: Pick<AuthenticationChallengeService, "verifyRecoveryToken" | "issueToken" | "consumeToken">;
  acceptPassword: typeof assertPasswordIsAcceptable;
  hashPassword: typeof hashPassword;
}

export class AdministratorRecoveryService {
  constructor(private readonly dependencies: AdministratorRecoveryDependencies = {
    repository: administratorRecoveryRepository,
    challenges: authenticationChallengeService,
    acceptPassword: assertPasswordIsAcceptable,
    hashPassword,
  }) {}

  async passkeyOptions(input: unknown, schoolId: string | null, origin: string) {
    const proof = recoveryEmailProofSchema.parse(input);
    return this.withEmailProof(proof, schoolId, (subject, transaction) =>
      issuePasskeyAssertionOptions(transaction, this.dependencies.challenges, subject, origin),
    );
  }

  async complete(input: unknown, schoolId: string | null, origin: string): Promise<void> {
    const proof = administratorResetSchema.parse(input);
    const password = await this.dependencies.acceptPassword(proof.password);
    const passwordHash = await this.dependencies.hashPassword(password);

    await this.withEmailProof(proof, schoolId, async (subject, transaction) => {
      const verified = await this.verifyFactor(
        transaction, subject, proof.factor, proof.flowToken, origin,
      );
      if (!verified) return recordRecoveryFactorRejection(transaction, subject, proof.factor.method);

      await applyPasswordReset(transaction, subject, passwordHash, proof.factor.method);
      return true;
    });
  }

  private async withEmailProof<T>(
    proof: RecoveryEmailProof,
    schoolId: string | null,
    operation: (subject: RecoverySubject, transaction: Prisma.TransactionClient) => Promise<T | null>,
  ): Promise<T> {
    const result = await this.dependencies.repository.withAdministrator({ flowId: proof.flowId, schoolId },
      async (subject, transaction) => {
        await this.dependencies.challenges.verifyRecoveryToken({
          id: proof.challengeId,
          flowId: proof.flowId,
          flowToken: proof.flowToken,
          schoolId,
          secret: proof.challengeSecret,
          target: subject.email,
        }, transaction);
        return operation(subject, transaction);
      },
    );
    if (result === null) throw new InvalidPasswordResetError();
    return result;
  }

  private async verifyFactor(
    transaction: Prisma.TransactionClient,
    subject: RecoverySubject,
    factor: AdminRecoveryFactor,
    flowToken: string,
    origin: string,
  ): Promise<boolean> {
    const verifiedAt = new Date();
    switch (factor.method) {
      case "PASSKEY":
        return verifyPasskeyAssertion(transaction, this.dependencies.challenges, subject,
          { challengeId: factor.challengeId, flowToken, response: factor.response }, origin, verifiedAt);
      case "RECOVERY_CODE":
        return consumeRecoveryCode(transaction, subject, factor.code, verifiedAt);
      case "TOTP": {
        if (subject.role !== UserRole.SCHOOL_ADMIN || subject.schoolId === null) return false;
        const credential = await lockTotpCredential(transaction, subject);
        return credential !== null && verifyLockedTotp(transaction, credential, factor.code, verifiedAt);
      }
    }
  }
}

export const administratorRecoveryService = new AdministratorRecoveryService();
