import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import { authenticationChallengeService, type AuthenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import { assertPasswordIsAcceptable, hashPassword } from "../password/password.service.js";
import { passwordResetRepository, type PasswordResetRepository } from "./password-reset.repository.js";
import { passwordResetSchema } from "./recovery-proof.schema.js";
import { InvalidPasswordResetError } from "./recovery.errors.js";

interface PasswordResetDependencies {
  repository: Pick<PasswordResetRepository, "reset">;
  challenges: Pick<AuthenticationChallengeService, "consumeToken">;
  acceptPassword: typeof assertPasswordIsAcceptable;
  hashPassword: typeof hashPassword;
}

export class PasswordResetService {
  constructor(private readonly dependencies: PasswordResetDependencies = {
    repository: passwordResetRepository,
    challenges: authenticationChallengeService,
    acceptPassword: assertPasswordIsAcceptable,
    hashPassword,
  }) {}

  async complete(input: unknown, schoolId: string): Promise<void> {
    const request = passwordResetSchema.parse(input);
    const password = await this.dependencies.acceptPassword(request.password);
    const passwordHash = await this.dependencies.hashPassword(password);
    const reset = await this.dependencies.repository.reset({
      schoolId,
      flowId: request.flowId,
      passwordHash,
    }, async (subject, transaction) => {
      await this.dependencies.challenges.consumeToken({
        id: request.challengeId,
        flowId: request.flowId,
        flowToken: request.flowToken,
        schoolId,
        secret: request.challengeSecret,
        target: subject.email,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
      }, transaction);
    });
    if (!reset) {
      throw new InvalidPasswordResetError();
    }
  }
}

export const passwordResetService = new PasswordResetService();
