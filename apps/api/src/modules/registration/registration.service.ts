import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  EmailOutboxKind,
  SchoolStatus,
} from "../../generated/prisma/enums.js";
import { RateLimitedError } from "../../shared/errors/http-errors.js";
import {
  authenticationChallengeService,
  InvalidAuthenticationChallengeError,
  type AuthenticationChallengeService,
} from "../auth/challenges/authentication-challenge.service.js";
import {
  authenticationFlowService,
  InvalidAuthenticationFlowError,
  type AuthenticationFlowService,
} from "../auth/flows/authentication-flow.service.js";
import {
  assertPasswordIsAcceptable,
  hashPassword,
} from "../auth/password/password.service.js";
import { waitForPublicAuthResponse } from "../auth/public-auth-response-floor.js";
import {
  buildPlatformAuthenticationLink,
} from "../email/email-link.js";
import {
  emailOutboxService,
  type EmailOutboxService,
} from "../email/email-outbox.service.js";
import {
  InvalidSchoolEmailVerificationError,
  RegistrationUnavailableError,
} from "./registration.errors.js";
import {
  schoolRegistrationRepository,
  type SchoolRegistrationRepository,
  type SchoolVerificationRecipient,
} from "./registration.repository.js";
import {
  publicSchoolRegistrationSchema,
  resendSchoolVerificationSchema,
  verifiedPublicRequestSchema,
} from "./registration.schema.js";

const verificationCredentialSchema = z
  .object({
    challengeId: z.uuid(),
    challengeSecret: z.string(),
    flowId: z.uuid(),
    flowToken: z.string(),
  })
  .strict();

interface SchoolRegistrationServiceDependencies {
  acceptPassword: (candidate: unknown) => Promise<string>;
  buildVerificationLink: typeof buildPlatformAuthenticationLink;
  challengeService: Pick<
    AuthenticationChallengeService,
    "consumeToken" | "issueToken"
  >;
  emailOutboxService: Pick<EmailOutboxService, "enqueue">;
  flowService: Pick<AuthenticationFlowService, "consume" | "issue">;
  generateId: () => string;
  hashAcceptedPassword: (password: string) => Promise<string>;
  now: () => Date;
  repository: SchoolRegistrationRepository;
}

const defaultDependencies: SchoolRegistrationServiceDependencies = {
  acceptPassword: assertPasswordIsAcceptable,
  buildVerificationLink: buildPlatformAuthenticationLink,
  challengeService: authenticationChallengeService,
  emailOutboxService,
  flowService: authenticationFlowService,
  generateId: randomUUID,
  hashAcceptedPassword: hashPassword,
  now: () => new Date(),
  repository: schoolRegistrationRepository,
};

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export class SchoolRegistrationService {
  constructor(
    private readonly dependencies: SchoolRegistrationServiceDependencies =
      defaultDependencies,
  ) {}

  async register(input: unknown, requestProof: unknown): Promise<{
    schoolId: string;
    status: typeof SchoolStatus.PENDING_EMAIL_VERIFICATION;
  }> {
    verifiedPublicRequestSchema.parse(requestProof);
    const registration = publicSchoolRegistrationSchema.parse(input);
    const acceptedPassword = await this.dependencies.acceptPassword(
      registration.administrator.password,
    );
    const passwordHash = await this.dependencies.hashAcceptedPassword(
      acceptedPassword,
    );
    const schoolId = this.dependencies.generateId();
    const administratorId = this.dependencies.generateId();
    const createdAt = this.dependencies.now();

    try {
      await this.dependencies.repository.createPending(
        {
          schoolId,
          schoolName: registration.school.name,
          schoolSlug: registration.school.slug,
          timezone: registration.school.timezone,
          administratorId,
          administratorEmail: registration.administrator.email,
          passwordHash,
          createdAt,
        },
        (transaction) => this.queueVerification({
          schoolId, administratorId, schoolName: registration.school.name,
          administratorEmail: registration.administrator.email,
        }, transaction),
      );
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new RegistrationUnavailableError();
      }

      throw error;
    }

    return Object.freeze({
      schoolId,
      status: SchoolStatus.PENDING_EMAIL_VERIFICATION,
    });
  }

  async resendVerification(input: unknown, requestProof: unknown) {
    verifiedPublicRequestSchema.parse(requestProof);
    const request = resendSchoolVerificationSchema.parse(input);
    const startedAt = performance.now();
    try {
      await this.dependencies.repository.resendVerification({ ...request, requestedAt: this.dependencies.now() },
        (recipient, transaction) => this.queueVerification(recipient, transaction));
    } catch (error: unknown) {
      if (!(error instanceof RateLimitedError)) throw error;
    }
    await waitForPublicAuthResponse(startedAt);
    return { status: "VERIFICATION_RESEND_ACCEPTED" as const };
  }

  private async queueVerification(recipient: SchoolVerificationRecipient, transaction: Prisma.TransactionClient): Promise<void> {
    const { schoolId, schoolName, administratorId: userId, administratorEmail } = recipient;
    const flow = await this.dependencies.flowService.issue({
      userId, schoolId, purpose: AuthenticationFlowPurpose.SCHOOL_REGISTRATION,
    }, transaction);
    const challenge = await this.dependencies.challengeService.issueToken({
      flowId: flow.id, flowExpiresAt: flow.expiresAt, userId, schoolId,
      purpose: AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION, target: administratorEmail,
    }, transaction);
    const verificationUrl = this.dependencies.buildVerificationLink("verify-email", {
      challengeId: challenge.id, challengeSecret: challenge.secret, flowId: flow.id, flowToken: flow.token,
    });
    await this.dependencies.emailOutboxService.enqueue({
      schoolId, userId, kind: EmailOutboxKind.SCHOOL_EMAIL_VERIFICATION, recipientEmail: administratorEmail,
      templateModel: { schoolName, verificationUrl },
    }, transaction);
  }

  async verifyEmail(input: unknown): Promise<{
    schoolId: string;
    status: typeof SchoolStatus.PENDING_PLATFORM_APPROVAL;
  }> {
    const credentials = verificationCredentialSchema.parse(input);
    const verifiedAt = this.dependencies.now();

    try {
      const context = await this.dependencies.repository.verifyEmail(
        {
          flowId: credentials.flowId,
          challengeId: credentials.challengeId,
          verifiedAt,
        },
        async (verification, transaction: Prisma.TransactionClient) => {
          await this.dependencies.challengeService.consumeToken(
            {
              id: credentials.challengeId,
              flowId: credentials.flowId,
              flowToken: credentials.flowToken,
              schoolId: verification.schoolId,
              secret: credentials.challengeSecret,
              purpose:
                AuthenticationChallengePurpose.SCHOOL_EMAIL_VERIFICATION,
              target: verification.administratorEmail,
            },
            transaction,
          );
          await this.dependencies.flowService.consume(
            {
              id: credentials.flowId,
              token: credentials.flowToken,
              schoolId: verification.schoolId,
              purpose: AuthenticationFlowPurpose.SCHOOL_REGISTRATION,
            },
            transaction,
          );
        },
      );

      return Object.freeze({
        schoolId: context.schoolId,
        status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
      });
    } catch (error: unknown) {
      if (
        error instanceof InvalidSchoolEmailVerificationError ||
        error instanceof InvalidAuthenticationChallengeError ||
        error instanceof InvalidAuthenticationFlowError
      ) {
        throw new InvalidSchoolEmailVerificationError();
      }

      throw error;
    }
  }
}

export const schoolRegistrationService = new SchoolRegistrationService();
