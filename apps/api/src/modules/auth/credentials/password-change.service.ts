import { z } from "zod";

import { UserRole } from "../../../generated/prisma/enums.js";
import { ERROR_CODES } from "../../../shared/errors/error-codes.js";
import { BadRequestError } from "../../../shared/errors/http-errors.js";
import { invalidateAuthenticationProofs } from "../flows/invalidate-authentication-proofs.js";
import { InvalidLoginError } from "../login/login.errors.js";
import { assertRecentAuthentication } from "../mfa/mfa-completion.js";
import { passwordProofSchema, passwordSchema } from "../password/password.schema.js";
import { assertPasswordIsAcceptable, hashPassword, verifyPassword } from "../password/password.service.js";
import { SESSION_REVOCATION_REASONS } from "../sessions/session.constants.js";
import { InvalidSessionError } from "../sessions/session.errors.js";
import { revokeOtherSessionRecords } from "../sessions/session.repository.write.js";
import { sessionService } from "../sessions/session.service.js";
import type { AuthenticatedRequestContext, IssuedSession } from "../sessions/session.types.js";
import { accountSessionRepository, type AccountSessionRepository } from "./account-session.repository.js";

const passwordChangeSchema = z.object({
  currentPassword: passwordProofSchema,
  newPassword: passwordSchema,
}).strict();

interface PasswordChangeDependencies {
  repository: Pick<AccountSessionRepository, "withActiveAccount">;
  acceptPassword: typeof assertPasswordIsAcceptable;
}

export class PasswordChangeService {
  constructor(private readonly dependencies: PasswordChangeDependencies = {
    repository: accountSessionRepository,
    acceptPassword: assertPasswordIsAcceptable,
  }) {}

  async change(input: unknown, context: AuthenticatedRequestContext): Promise<IssuedSession> {
    const request = passwordChangeSchema.parse(input);
    const isAdministrator = context.role === UserRole.SCHOOL_ADMIN || context.role === UserRole.PLATFORM_ADMIN;
    const expectedHash = await this.dependencies.repository.withActiveAccount(context, async (account) => {
      if (isAdministrator) assertRecentAuthentication(account.context, account.checkedAt);
      return account.passwordHash;
    });

    if (!(await verifyPassword(expectedHash, request.currentPassword))) {
      await this.dependencies.repository.withActiveAccount(context, async (account, transaction) => {
        await transaction.securityEvent.create({ data: {
          schoolId: context.schoolId,
          actorUserId: context.userId,
          subjectUserId: context.userId,
          sessionId: context.sessionId,
          eventType: "authentication.password_change_rejected",
          outcome: "FAILURE",
          createdAt: account.checkedAt,
        } });
      });
      throw new InvalidLoginError();
    }
    if (request.currentPassword === request.newPassword) {
      throw new BadRequestError({
        code: ERROR_CODES.PASSWORD_REJECTED,
        message: "Choose a password different from your current password.",
      });
    }

    const password = await this.dependencies.acceptPassword(request.newPassword);
    const passwordHash = await hashPassword(password);

    return this.dependencies.repository.withActiveAccount(context, async (account, transaction) => {
      const { context: current, checkedAt: changedAt } = account;
      if (account.passwordHash !== expectedHash) throw new InvalidSessionError();
      if (isAdministrator) assertRecentAuthentication(current, changedAt);

      const { userId, schoolId, sessionId } = current;
      await transaction.user.update({
        where: { id: userId, schoolId }, data: { passwordHash, passwordChangedAt: changedAt },
      });
      await invalidateAuthenticationProofs(transaction, current, changedAt);
      const revokedSessions = await revokeOtherSessionRecords(
        transaction, current, changedAt, SESSION_REVOCATION_REASONS.SECURITY_CREDENTIAL_CHANGED,
      );
      const rotated = await sessionService.rotate(current, {
        passwordAuthenticatedAt: isAdministrator ? new Date(current.passwordAuthenticatedAt) : changedAt,
        mfaAuthenticatedAt: current.mfaAuthenticatedAt ? new Date(current.mfaAuthenticatedAt) : null,
        mfaMethod: current.mfaMethod,
      }, transaction);
      await transaction.securityEvent.create({ data: {
        schoolId, actorUserId: userId, subjectUserId: userId, sessionId,
        eventType: "authentication.password_changed",
        outcome: "SUCCESS",
        metadata: { revokedOtherSessions: revokedSessions },
        createdAt: changedAt,
      } });
      return rotated;
    });
  }
}

export const passwordChangeService = new PasswordChangeService();
