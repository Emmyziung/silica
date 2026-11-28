import type { Prisma } from "../../generated/prisma/client.js";
import { SchoolStatus } from "../../generated/prisma/enums.js";
import { ConflictError, NotFoundError } from "../../shared/errors/http-errors.js";
import { SESSION_REVOCATION_REASONS } from "../auth/sessions/session.constants.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";

export async function suspendSchool(
  transaction: Prisma.TransactionClient,
  schoolId: string,
  actor: AuthenticatedRequestContext,
) {
  const [school] = await transaction.$queryRaw<{ status: SchoolStatus }[]>`
    SELECT status FROM public.schools WHERE id = ${schoolId}::uuid FOR UPDATE
  `;
  if (!school) throw new NotFoundError({ message: "The school was not found." });
  if (school.status === SchoolStatus.SUSPENDED) return { schoolId, status: SchoolStatus.SUSPENDED };
  if (school.status !== SchoolStatus.ACTIVE) {
    throw new ConflictError({ message: "Only an active school can be suspended." });
  }

  const suspendedAt = new Date();
  await transaction.school.update({ where: { id: schoolId }, data: { status: SchoolStatus.SUSPENDED } });
  const revokedSessions = await transaction.$executeRaw`
    UPDATE public.sessions
       SET revoked_at = GREATEST(created_at, ${suspendedAt}),
           revocation_reason = ${SESSION_REVOCATION_REASONS.SECURITY_STATE_CHANGED}
     WHERE school_id = ${schoolId}::uuid AND revoked_at IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE public.authentication_challenges SET consumed_at = GREATEST(created_at, ${suspendedAt})
     WHERE school_id = ${schoolId}::uuid AND consumed_at IS NULL
  `;
  await transaction.$executeRaw`
    UPDATE public.authentication_flows SET consumed_at = GREATEST(created_at, ${suspendedAt})
     WHERE school_id = ${schoolId}::uuid AND consumed_at IS NULL
  `;
  await transaction.securityEvent.create({ data: {
    schoolId, actorUserId: actor.userId, sessionId: actor.sessionId, eventType: "school.suspended",
    outcome: "SUCCESS", createdAt: suspendedAt, metadata: { revokedSessions },
  } });
  return { schoolId, status: SchoolStatus.SUSPENDED };
}
