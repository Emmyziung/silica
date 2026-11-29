import type { Prisma } from "../../generated/prisma/client.js";
import type { TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import type { AcademicAuditAction, AcademicAuditEntityType } from "./audit/academic-audit.types.js";

export interface AcademicAuditActor {
  schoolId: string;
  userId: string;
  sessionId?: string;
  requestId?: string;
}

export async function auditAcademicAction(
  db: TenantTransaction, actor: AcademicAuditActor, eventType: AcademicAuditAction,
  entityType: AcademicAuditEntityType, entityId: string, details: Prisma.InputJsonObject,
) {
  const { id: eventId } = await db.securityEvent.create({
    data: {
      schoolId: actor.schoolId, actorUserId: actor.userId, sessionId: actor.sessionId ?? null,
      requestId: actor.requestId ?? null, eventType, entityType, entityId, outcome: "SUCCESS",
    },
    select: { id: true },
  });
  await db.academicAuditDetail.createMany({ data: { schoolId: actor.schoolId, eventId, details } });
}
