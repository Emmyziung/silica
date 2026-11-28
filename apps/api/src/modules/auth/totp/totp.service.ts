import { env } from "../../../config/env.js";
import { AuthenticationFlowPurpose, UserRole } from "../../../generated/prisma/enums.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { completeMfaFlow, type MfaCompletionResult } from "../mfa/mfa-completion.js";
import {
  mfaFlowRepository,
  rejectLockedMfaFlow,
  type MfaFlowRepository,
} from "../mfa/mfa-flow.repository.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import { TOTP_ENROLLMENT_LIFETIME_MILLISECONDS } from "../mfa/mfa.constants.js";
import {
  createTotpEnrollment,
  decryptTotpSecret,
  matchTotpTimeStep,
} from "./totp.crypto.js";
import {
  acceptTotpTimeStep,
  lockTotpCredential,
  storePendingTotpCredential,
} from "./totp.repository.js";
import {
  totpEnrollmentRequestSchema,
  totpFlowRequestSchema,
} from "./totp.schema.js";

const ENROLLMENT_PURPOSES = new Set([
  AuthenticationFlowPurpose.MFA_ENROLLMENT,
]);
const AUTHENTICATION_PURPOSES = new Set([
  AuthenticationFlowPurpose.LOGIN,
  AuthenticationFlowPurpose.STEP_UP,
]);

interface TotpServiceDependencies {
  flowRepository: Pick<MfaFlowRepository, "withLocked">;
  now: () => Date;
}

const defaultDependencies: TotpServiceDependencies = {
  flowRepository: mfaFlowRepository,
  now: () => new Date(),
};

export class TotpService {
  constructor(
    private readonly dependencies: TotpServiceDependencies = defaultDependencies,
  ) {}

  async beginEnrollment(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
  ): Promise<{
    secret: string;
    otpauthUri: string;
    expiresAt: string;
  }> {
    const request = totpEnrollmentRequestSchema.parse(input);
    const startedAt = this.dependencies.now();

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes: ENROLLMENT_PURPOSES,
        at: startedAt,
      },
      async (flow, transaction) => {
        if (flow.userRole !== UserRole.SCHOOL_ADMIN || flow.schoolId === null) {
          throw new FactorOperationDeniedError();
        }

        const enrollment = createTotpEnrollment({
          userId: flow.userId,
          schoolId: flow.schoolId,
          email: flow.email,
          issuer: env.WEBAUTHN_RP_NAME,
        });
        const expiresAt = new Date(
          Math.min(
            flow.expiresAt.getTime(),
            startedAt.getTime() + TOTP_ENROLLMENT_LIFETIME_MILLISECONDS,
          ),
        );

        await storePendingTotpCredential(
          transaction,
          flow,
          enrollment.encrypted,
          startedAt,
          expiresAt,
        );

        return Object.freeze({
          secret: enrollment.secret,
          otpauthUri: enrollment.uri,
          expiresAt: expiresAt.toISOString(),
        });
      },
    );
  }

  async confirmEnrollment(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
  ): Promise<MfaCompletionResult> {
    return this.verifyCode(
      input,
      schoolId,
      currentContext,
      ENROLLMENT_PURPOSES,
      true,
    );
  }

  async verify(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
  ): Promise<MfaCompletionResult> {
    return this.verifyCode(
      input,
      schoolId,
      currentContext,
      AUTHENTICATION_PURPOSES,
      false,
    );
  }

  private async verifyCode(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    allowedPurposes: ReadonlySet<AuthenticationFlowPurpose>,
    enrollment: boolean,
  ): Promise<MfaCompletionResult> {
    const request = totpFlowRequestSchema.parse(input);
    const verifiedAt = this.dependencies.now();

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes,
        at: verifiedAt,
      },
      async (flow, transaction) => {
        if (flow.userRole !== UserRole.SCHOOL_ADMIN || flow.schoolId === null) {
          throw new FactorOperationDeniedError();
        }

        const credential = await lockTotpCredential(transaction, flow);
        const stateIsValid = credential !== null &&
          (enrollment
            ? credential.confirmedAt === null &&
              credential.enrollmentFlowId === flow.id &&
              credential.enrollmentExpiresAt !== null &&
              credential.enrollmentExpiresAt > verifiedAt
            : credential.confirmedAt !== null);

        if (!credential || !stateIsValid) {
          return rejectLockedMfaFlow(transaction, flow, verifiedAt, "TOTP");
        }

        const plaintext = decryptTotpSecret({
          userId: flow.userId,
          schoolId: flow.schoolId,
          encrypted: {
            ciphertext: Buffer.from(credential.encryptedSecret),
            nonce: Buffer.from(credential.encryptionNonce),
            tag: Buffer.from(credential.encryptionTag),
            keyVersion: credential.keyVersion,
          },
        });

        try {
          const timeStep = matchTotpTimeStep(
            plaintext,
            request.code,
            verifiedAt,
          );
          const accepted = timeStep !== null &&
            await acceptTotpTimeStep(
              transaction,
              credential,
              timeStep,
              verifiedAt,
              enrollment,
            );

          if (!accepted) {
            return rejectLockedMfaFlow(transaction, flow, verifiedAt, "TOTP");
          }
        } finally {
          plaintext.fill(0);
        }

        return completeMfaFlow(transaction, {
          flow,
          completedAt: verifiedAt,
          method: "TOTP",
          currentContext,
          factorChanged: enrollment,
        });
      },
    );
  }
}

export const totpService = new TotpService();
