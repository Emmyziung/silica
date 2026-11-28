import type { Prisma } from "../../generated/prisma/client.js";
import { UserRole, UserStatus } from "../../generated/prisma/enums.js";
import { ConflictError, ScopedResourceUnavailableError } from "../../shared/errors/http-errors.js";
import { accountSessionRepository, type AccountSessionRepository } from "../auth/credentials/account-session.repository.js";
import { invalidateAuthenticationProofs } from "../auth/flows/invalidate-authentication-proofs.js";
import { SESSION_REVOCATION_REASONS } from "../auth/sessions/session.constants.js";
import type { SessionTransactionRunner } from "../auth/sessions/session.repository.js";
import { runSessionTransaction } from "../auth/sessions/session.repository.scope.js";
import { revokeSubjectSessions } from "../auth/sessions/session.repository.write.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import { assertRecentAuthentication } from "../auth/mfa/mfa-completion.js";

export interface TenantUserAccessContext extends AuthenticatedRequestContext {
  role: typeof UserRole.SCHOOL_ADMIN;
  schoolId: string;
}

export interface LockedTenantUserAccess {
  userId: string;
  role: Exclude<UserRole, typeof UserRole.PLATFORM_ADMIN>;
  status: UserStatus;
}

export class TenantUserAccessRepository {
  constructor(
    private readonly runTransaction: SessionTransactionRunner = runSessionTransaction,
    private readonly accounts: Pick<AccountSessionRepository, "withActiveAccount"> = accountSessionRepository,
  ) {}

  async withTarget<T>(
    context: TenantUserAccessContext,
    userId: string,
    operation: (target: LockedTenantUserAccess, transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const { schoolId } = context;
    return this.runTransaction(schoolId, async (transaction) => {
      // Serialize administrator-removing changes within one school before locking accounts.
      await transaction.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended('silica:tenant-user-access:' || ${schoolId}::text, 0))
      `;
      return this.accounts.withActiveAccount(context, async (actor, activeTransaction) => {
        assertRecentAuthentication(actor.context, actor.checkedAt);
        const [target] = await activeTransaction.$queryRaw<LockedTenantUserAccess[]>`
          SELECT id AS "userId", role, status
            FROM public.users
           WHERE id = ${userId}::uuid AND school_id = ${schoolId}::uuid AND role <> 'PLATFORM_ADMIN'
           FOR UPDATE
        `;
        if (!target) throw new ScopedResourceUnavailableError({ message: "The user was not found." });
        return operation(target, activeTransaction);
      }, transaction);
    });
  }
}

export async function assertCanRemoveSchoolAdministrator(
  transaction: Prisma.TransactionClient,
  schoolId: string,
  target: LockedTenantUserAccess,
): Promise<void> {
  if (target.role !== UserRole.SCHOOL_ADMIN || target.status !== UserStatus.ACTIVE) return;
  const count = await transaction.user.count({ where: {
    schoolId, role: UserRole.SCHOOL_ADMIN, status: UserStatus.ACTIVE, id: { not: target.userId },
  } });
  if (count === 0) {
    throw new ConflictError({ message: "The school must keep at least one active administrator." });
  }
}

export async function revokeTenantUserAccess(
  transaction: Prisma.TransactionClient,
  subject: { userId: string; schoolId: string },
  changedAt: Date,
): Promise<number> {
  await invalidateAuthenticationProofs(transaction, subject, changedAt);
  return revokeSubjectSessions(transaction, subject, changedAt, SESSION_REVOCATION_REASONS.SECURITY_STATE_CHANGED);
}

export const tenantUserAccessRepository = new TenantUserAccessRepository();
