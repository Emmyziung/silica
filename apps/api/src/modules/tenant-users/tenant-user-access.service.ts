import { z } from "zod";

import { UserRole, UserStatus } from "../../generated/prisma/enums.js";
import { BadRequestError, ConflictError, ForbiddenError } from "../../shared/errors/http-errors.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import {
  assertCanRemoveSchoolAdministrator,
  revokeTenantUserAccess,
  tenantUserAccessRepository,
  type TenantUserAccessContext,
  type TenantUserAccessRepository,
} from "./tenant-user-access.repository.js";
import { tenantUserRoleChangeSchema } from "./tenant-user-access.schema.js";

function tenantAdministrator(context: AuthenticatedRequestContext): TenantUserAccessContext {
  if (context.role !== UserRole.SCHOOL_ADMIN || context.schoolId === null) throw new ForbiddenError();
  return { ...context, role: context.role, schoolId: context.schoolId };
}

export class TenantUserAccessService {
  constructor(private readonly repository: Pick<TenantUserAccessRepository, "withTarget"> = tenantUserAccessRepository) {}

  async suspend(targetId: unknown, context: AuthenticatedRequestContext) {
    const actor = tenantAdministrator(context);
    const userId = z.uuid().parse(targetId);
    return this.repository.withTarget(actor, userId, async (target, transaction) => {
      if (target.status === UserStatus.SUSPENDED) return { userId, status: UserStatus.SUSPENDED };
      await assertCanRemoveSchoolAdministrator(transaction, actor.schoolId, target);
      const changedAt = new Date();
      const subject = { userId, schoolId: actor.schoolId };
      await transaction.user.update({
        where: { id: userId, schoolId: subject.schoolId }, data: { status: UserStatus.SUSPENDED },
      });
      const revokedSessions = await revokeTenantUserAccess(transaction, subject, changedAt);
      await transaction.securityEvent.create({ data: {
        schoolId: subject.schoolId, actorUserId: actor.userId, subjectUserId: userId, sessionId: actor.sessionId,
        eventType: "user.suspended", outcome: "SUCCESS", metadata: { revokedSessions }, createdAt: changedAt,
      } });
      return { userId, status: UserStatus.SUSPENDED };
    });
  }

  async changeRole(targetId: unknown, body: unknown, context: AuthenticatedRequestContext) {
    const actor = tenantAdministrator(context);
    const userId = z.uuid().parse(targetId);
    const request = tenantUserRoleChangeSchema.parse(body);
    const { role } = request;

    try {
      return await this.repository.withTarget(actor, userId, async (target, transaction) => {
        if (target.status !== UserStatus.ACTIVE) {
          throw new ConflictError({ message: "A role change requires an active account." });
        }
        if (target.role === UserRole.GUARDIAN) throw new ConflictError({ message: "Parent access is managed from the student record." });
        if (target.role === role) return { userId, role, status: UserStatus.ACTIVE };

        await assertCanRemoveSchoolAdministrator(transaction, actor.schoolId, target);
        const subject = { userId, schoolId: actor.schoolId };
        if (target.role === UserRole.SCHOOL_ADMIN && request.role === UserRole.TEACHER) {
          const profile = await transaction.academicStaff.findUnique({
            where: { schoolId_userId: subject }, select: { id: true },
          });
          if (!profile) {
            if (!request.displayName) throw new BadRequestError({ message: "Enter a display name for the new teaching profile." });
            await transaction.academicStaff.create({ data: { ...subject, displayName: request.displayName } });
          }
        }
        if (target.role === UserRole.SCHOOL_ADMIN) {
          await transaction.passkeyCredential.deleteMany({ where: subject });
          await transaction.totpCredential.deleteMany({ where: subject });
          await transaction.recoveryCode.deleteMany({ where: subject });
        }

        const changedAt = new Date();
        const username = request.role === UserRole.STUDENT ? request.username : null;
        const status = role === UserRole.SCHOOL_ADMIN ? UserStatus.PENDING_VERIFICATION : UserStatus.ACTIVE;
        await transaction.user.update({
          where: { id: userId, schoolId: subject.schoolId }, data: { role, status, username, normalizedUsername: username },
        });
        const revokedSessions = await revokeTenantUserAccess(transaction, subject, changedAt);
        await transaction.securityEvent.create({ data: {
          schoolId: subject.schoolId, actorUserId: actor.userId, subjectUserId: userId, sessionId: actor.sessionId,
          eventType: "user.role_changed", outcome: "SUCCESS", createdAt: changedAt,
          metadata: { previousRole: target.role, role, status, revokedSessions },
        } });
        return { userId, role, status };
      });
    } catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        throw new ConflictError({ message: "This username is unavailable." });
      }
      throw error;
    }
  }
}

export const tenantUserAccessService = new TenantUserAccessService();
