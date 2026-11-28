import { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import {
  completeMfaFlow,
  type MfaCompletionResult,
} from "../mfa/mfa-completion.js";
import {
  mfaFlowRepository,
  rejectLockedMfaFlow,
  type MfaFlowRepository,
} from "../mfa/mfa-flow.repository.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { parseRecoveryCode } from "./recovery-code.crypto.js";
import { consumeRecoveryCode } from "./recovery-code.repository.js";
import { recoveryCodeVerificationSchema } from "./recovery-code.schema.js";

const RECOVERY_CODE_PURPOSES = new Set([
  AuthenticationFlowPurpose.LOGIN,
  AuthenticationFlowPurpose.STEP_UP,
]);

interface RecoveryCodeServiceDependencies {
  flowRepository: Pick<MfaFlowRepository, "withLocked">;
  now: () => Date;
}

const defaultDependencies: RecoveryCodeServiceDependencies = {
  flowRepository: mfaFlowRepository,
  now: () => new Date(),
};

export class RecoveryCodeService {
  constructor(
    private readonly dependencies: RecoveryCodeServiceDependencies =
      defaultDependencies,
  ) {}

  async verify(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
  ): Promise<MfaCompletionResult> {
    const request = recoveryCodeVerificationSchema.parse(input);
    const code = parseRecoveryCode(request.code);
    const verifiedAt = this.dependencies.now();

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes: RECOVERY_CODE_PURPOSES,
        at: verifiedAt,
      },
      async (flow, transaction) => {
        const accepted = await consumeRecoveryCode(
          transaction,
          flow,
          code,
          verifiedAt,
        );

        if (!accepted) {
          return rejectLockedMfaFlow(
            transaction,
            flow,
            verifiedAt,
            "RECOVERY_CODE",
          );
        }

        return completeMfaFlow(transaction, {
          flow,
          completedAt: verifiedAt,
          method: "RECOVERY_CODE",
          currentContext,
          factorChanged: false,
        });
      },
    );
  }
}

export const recoveryCodeService = new RecoveryCodeService();
