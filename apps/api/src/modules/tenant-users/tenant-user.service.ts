import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  EmailOutboxKind,
  UserRole,
  UserStatus,
} from "../../generated/prisma/enums.js";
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
import { buildTenantAuthenticationLink } from "../email/email-link.js";
import {
  emailOutboxService,
  type EmailOutboxService,
} from "../email/email-outbox.service.js";
import { verifiedPublicRequestSchema } from "../registration/registration.schema.js";
import {
  InvalidAccountActivationError,
  TenantUserInvitationUnavailableError,
} from "./tenant-user.errors.js";
import {
  tenantUserRepository,
  type TenantUserActivationContext,
  type TenantUserRepository,
} from "./tenant-user.repository.js";
import {
  accountActivationSchema,
  createTenantUserSchema,
  guardianInvitationSchema,
  tenantAdministratorContextSchema,
} from "./tenant-user.schema.js";

interface TenantUserServiceDependencies {
  acceptPassword: (candidate: unknown) => Promise<string>;
  buildActivationLink: typeof buildTenantAuthenticationLink;
  challengeService: Pick<
    AuthenticationChallengeService,
    "consumeToken" | "issueToken"
  >;
  emailOutboxService: Pick<EmailOutboxService, "enqueue">;
  flowService: Pick<AuthenticationFlowService, "consume" | "issue">;
  generateId: () => string;
  hashAcceptedPassword: (password: string) => Promise<string>;
  now: () => Date;
  repository: TenantUserRepository;
}

const defaultDependencies: TenantUserServiceDependencies = {
  acceptPassword: assertPasswordIsAcceptable,
  buildActivationLink: buildTenantAuthenticationLink,
  challengeService: authenticationChallengeService,
  emailOutboxService,
  flowService: authenticationFlowService,
  generateId: randomUUID,
  hashAcceptedPassword: hashPassword,
  now: () => new Date(),
  repository: tenantUserRepository,
};

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export class TenantUserService {
  constructor(
    private readonly dependencies: TenantUserServiceDependencies =
      defaultDependencies,
  ) {}

  async invite(input: unknown, authenticatedContext: unknown, attachment?: {
    kind: "guardian" | "staff" | "student";
    attach: (userId: string, db: Prisma.TransactionClient) => Promise<void>;
  }): Promise<{
    userId: string;
    status: typeof UserStatus.INVITED;
  }> {
    const invitation = attachment?.kind === "guardian" ? guardianInvitationSchema.parse(input) : createTenantUserSchema.parse(input);
    const actor = tenantAdministratorContextSchema.parse(authenticatedContext);
    const userId = this.dependencies.generateId();
    const createdAt = this.dependencies.now();

    try {
      await this.dependencies.repository.createInvited(
        {
          ...actor,
          userId,
          email: invitation.email,
          role: invitation.role,
          username: "username" in invitation ? invitation.username ?? null : null,
          createdAt,
        },
        async ({ schoolSlug }, transaction) => {
          await attachment?.attach(userId, transaction);
          await this.queueActivation({ userId, schoolId: actor.schoolId, schoolSlug, email: invitation.email }, transaction);
        },
      );
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new TenantUserInvitationUnavailableError();
      }

      throw error;
    }

    return Object.freeze({ userId, status: UserStatus.INVITED });
  }

  async resendActivation(userIdInput: unknown, authenticatedContext: unknown, authorizeTarget?: (transaction: Prisma.TransactionClient) => Promise<void>) {
    const actor = tenantAdministratorContextSchema.parse(authenticatedContext);
    const userId = z.uuid().parse(userIdInput);
    await this.dependencies.repository.resendActivation({ ...actor, userId, createdAt: this.dependencies.now() },
      (target, transaction) => this.queueActivation(target, transaction), authorizeTarget);
    return { userId, status: UserStatus.INVITED };
  }

  private async queueActivation(
    target: Pick<TenantUserActivationContext, "schoolId" | "schoolSlug" | "userId" | "email">,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    const { userId, schoolId, schoolSlug, email } = target;
    const flow = await this.dependencies.flowService.issue({
      userId, schoolId, purpose: AuthenticationFlowPurpose.ACCOUNT_ACTIVATION,
    }, transaction);
    const challenge = await this.dependencies.challengeService.issueToken({
      flowId: flow.id, flowExpiresAt: flow.expiresAt, userId, schoolId,
      purpose: AuthenticationChallengePurpose.ACCOUNT_ACTIVATION, target: email,
    }, transaction);
    const activationUrl = this.dependencies.buildActivationLink(schoolSlug, "activate-account", {
      challengeId: challenge.id, challengeSecret: challenge.secret, flowId: flow.id, flowToken: flow.token,
    });
    await this.dependencies.emailOutboxService.enqueue({
      schoolId, userId, kind: EmailOutboxKind.ACCOUNT_ACTIVATION, recipientEmail: email,
      templateModel: { activationUrl },
    }, transaction);
  }

  async activate(input: unknown, requestProof: unknown, schoolId: string): Promise<{
    schoolId: string;
    userId: string;
    status: UserStatus;
    username?: string;
  }> {
    verifiedPublicRequestSchema.parse(requestProof);
    const activation = accountActivationSchema.parse(input);
    const acceptedPassword = await this.dependencies.acceptPassword(
      activation.password,
    );
    const passwordHash = await this.dependencies.hashAcceptedPassword(
      acceptedPassword,
    );
    const activatedAt = this.dependencies.now();

    try {
      const result = await this.dependencies.repository.activate(
        {
          schoolId,
          flowId: activation.flowId,
          challengeId: activation.challengeId,
          passwordHash,
          activatedAt,
        },
        async (context, transaction) => {
          await this.dependencies.challengeService.consumeToken(
            {
              id: activation.challengeId,
              flowId: activation.flowId,
              flowToken: activation.flowToken,
              schoolId: context.schoolId,
              secret: activation.challengeSecret,
              purpose: AuthenticationChallengePurpose.ACCOUNT_ACTIVATION,
              target: context.email,
            },
            transaction,
          );
          await this.dependencies.flowService.consume(
            {
              id: activation.flowId,
              token: activation.flowToken,
              schoolId: context.schoolId,
              purpose: AuthenticationFlowPurpose.ACCOUNT_ACTIVATION,
            },
            transaction,
          );
        },
      );

      return Object.freeze({
        schoolId: result.schoolId,
        userId: result.userId,
        status: result.status,
        ...(result.role === UserRole.STUDENT && result.username ? { username: result.username } : {}),
      });
    } catch (error: unknown) {
      if (
        error instanceof InvalidAccountActivationError ||
        error instanceof InvalidAuthenticationChallengeError ||
        error instanceof InvalidAuthenticationFlowError
      ) {
        throw new InvalidAccountActivationError();
      }

      throw error;
    }
  }
}

export const tenantUserService = new TenantUserService();
