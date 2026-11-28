import type { Prisma } from "../../../generated/prisma/client.js";
import { UserRole } from "../../../generated/prisma/enums.js";
import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError } from "../../../shared/errors/http-errors.js";
import { buildAuthenticationEmailLink } from "../../email/email-link.js";
import { emailOutboxService, type EmailOutboxService } from "../../email/email-outbox.service.js";
import { authenticationChallengeService, InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../flows/authentication-flow.service.js";
import { invalidateAuthenticationProofs } from "../flows/invalidate-authentication-proofs.js";
import { InvalidLoginError } from "../login/login.errors.js";
import { assertRecentAuthentication } from "../mfa/mfa-completion.js";
import { verifyPassword } from "../password/password.service.js";
import { SESSION_REVOCATION_REASONS } from "../sessions/session.constants.js";
import { revokeSubjectSessions } from "../sessions/session.repository.write.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { accountSessionRepository, type AccountSessionRepository } from "./account-session.repository.js";
import { persistNewEmailAddress } from "./email-change.repository.js";
import { confirmEmailChangeSchema, startEmailChangeSchema } from "./email-change.schema.js";

interface EmailChangeDependencies {
  repository: Pick<AccountSessionRepository, "withActiveAccount">;
  outbox: Pick<EmailOutboxService, "enqueue">;
}

function assertAdministratorStepUp(context: AuthenticatedRequestContext, at: Date): void {
  if (context.role === UserRole.SCHOOL_ADMIN || context.role === UserRole.PLATFORM_ADMIN) {
    assertRecentAuthentication(context, at);
  }
}

function auditEmailChange(
  transaction: Prisma.TransactionClient,
  context: AuthenticatedRequestContext,
  eventType: string,
  outcome: "SUCCESS" | "FAILURE",
  createdAt: Date,
  metadata?: { revokedSessions: number },
) {
  return transaction.securityEvent.create({ data: {
    schoolId: context.schoolId, actorUserId: context.userId, subjectUserId: context.userId,
    sessionId: context.sessionId, eventType, outcome, createdAt,
    ...(metadata ? { metadata } : {}),
  } });
}

export class EmailChangeService {
  constructor(private readonly dependencies: EmailChangeDependencies = {
    repository: accountSessionRepository,
    outbox: emailOutboxService,
  }) {}

  async start(input: unknown, context: AuthenticatedRequestContext, origin: string): Promise<void> {
    const request = startEmailChangeSchema.parse(input);
    const accepted = await this.dependencies.repository.withActiveAccount(context, async (account, transaction) => {
      const { userId, schoolId, sessionId } = account.context;
      assertAdministratorStepUp(account.context, account.checkedAt);
      if (!(await verifyPassword(account.passwordHash, request.currentPassword))) {
        await auditEmailChange(transaction, account.context, "authentication.email_change_password_rejected", "FAILURE", account.checkedAt);
        return false;
      }
      if (account.email.toLowerCase() === request.newEmail) {
        throw new BadRequestError({ message: "Enter an email address different from your current one." });
      }

      const authenticatedAt = new Date();
      const flow = await authenticationFlowService.issue({
        userId, schoolId, sessionId, purpose: "EMAIL_CHANGE", passwordAuthenticatedAt: authenticatedAt,
      }, transaction);
      const challenge = await authenticationChallengeService.issueEmailOwnershipCode({
        userId, schoolId, sessionId, flowId: flow.id, flowExpiresAt: flow.expiresAt,
        purpose: "EMAIL_CHANGE_NEW", target: request.newEmail,
      }, transaction);
      const confirmationUrl = buildAuthenticationEmailLink(origin, "verify-email-change", {
        flowId: flow.id, flowToken: flow.token, challengeId: challenge.id, challengeSecret: challenge.secret,
      });
      await this.dependencies.outbox.enqueue({
        userId, schoolId, kind: "EMAIL_CHANGE_NEW", recipientEmail: request.newEmail,
        templateModel: { confirmationUrl },
      }, transaction);
      await auditEmailChange(transaction, account.context, "authentication.email_change_requested", "SUCCESS", authenticatedAt);
      return true;
    });
    if (!accepted) throw new InvalidLoginError();
  }

  async confirm(input: unknown, context: AuthenticatedRequestContext, origin: string): Promise<void> {
    const request = confirmEmailChangeSchema.parse(input);
    const confirmed = await this.dependencies.repository.withActiveAccount(context, async (account, transaction) => {
      const { userId, schoolId, sessionId } = account.context;
      const changedAt = account.checkedAt;
      assertAdministratorStepUp(account.context, changedAt);
      try {
        const proof = await authenticationChallengeService.consumeEmailOwnershipCode({
          id: request.challengeId, flowId: request.flowId, flowToken: request.flowToken,
          schoolId, sessionId, secret: request.code, target: request.newEmail, purpose: "EMAIL_CHANGE_NEW",
        }, transaction);
        if (proof.userId !== userId) throw new InvalidAuthenticationChallengeError();
      } catch (error: unknown) {
        if (!(error instanceof InvalidAuthenticationChallengeError)) throw error;
        await auditEmailChange(transaction, account.context, "authentication.email_change_proof_rejected", "FAILURE", changedAt);
        return false;
      }

      await persistNewEmailAddress(transaction, account.context, request.newEmail, changedAt);
      await invalidateAuthenticationProofs(transaction, account.context, changedAt);
      const revokedSessions = await revokeSubjectSessions(
        transaction, account.context, changedAt, SESSION_REVOCATION_REASONS.SECURITY_CREDENTIAL_CHANGED,
      );
      await this.dependencies.outbox.enqueue({
        userId, schoolId, kind: "EMAIL_CHANGE_CURRENT", recipientEmail: account.email,
        templateModel: { changedAt: changedAt.toISOString(), securityUrl: new URL("/security", origin).toString() },
      }, transaction);
      await auditEmailChange(transaction, account.context, "authentication.email_changed", "SUCCESS", changedAt, { revokedSessions });
      return true;
    });
    if (!confirmed) {
      throw new BadRequestError({ code: ERROR_CODES.INVALID_EMAIL_CHANGE, message: "The email change proof is invalid or has expired." });
    }
  }
}

export const emailChangeService = new EmailChangeService();
