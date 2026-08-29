import type { Prisma } from "../../../generated/prisma/client.js";
import {
  passwordAuthenticationRepository,
  type PasswordAuthenticationRepository,
} from "./password-authentication.repository.js";
import {
  verifyPasswordAndUpgrade,
  type PasswordVerificationResult,
} from "./password.service.js";

export interface PasswordCredential {
  userId: string;
  schoolId: string | null;
  passwordHash: string | null;
}

interface PasswordAuthenticationServiceDependencies {
  repository: PasswordAuthenticationRepository;
  verifyAndUpgrade: (
    passwordHash: string | null | undefined,
    candidate: string,
  ) => Promise<PasswordVerificationResult>;
}

const defaultDependencies: PasswordAuthenticationServiceDependencies = {
  repository: passwordAuthenticationRepository,
  verifyAndUpgrade: verifyPasswordAndUpgrade,
};

export class PasswordAuthenticationService {
  constructor(
    private readonly dependencies: PasswordAuthenticationServiceDependencies =
      defaultDependencies,
  ) {}

  async verify(
    credential: PasswordCredential | null,
    candidate: string,
    transaction?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const verification = await this.dependencies.verifyAndUpgrade(
      credential?.passwordHash ?? null,
      candidate,
    );

    if (!verification.verified || !credential) {
      return false;
    }

    if (!verification.replacementHash) {
      return true;
    }

    return this.dependencies.repository.upgradeHashIfCurrent(
      {
        userId: credential.userId,
        schoolId: credential.schoolId,
        expectedHash: credential.passwordHash ?? "",
        replacementHash: verification.replacementHash,
      },
      transaction,
    );
  }
}

export const passwordAuthenticationService =
  new PasswordAuthenticationService();
