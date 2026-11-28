import type { Prisma } from "../../generated/prisma/client.js";
import type { TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";

export interface AcademicAuditActor {
  schoolId: string;
  userId: string;
  sessionId?: string;
  requestId?: string;
}

export function auditAcademicAction(
  db: TenantTransaction, actor: AcademicAuditActor, eventType: string, metadata: Prisma.InputJsonObject,
) {
  return db.securityEvent.create({
    data: {
      schoolId: actor.schoolId, actorUserId: actor.userId, sessionId: actor.sessionId ?? null,
      requestId: actor.requestId ?? null, eventType, outcome: "SUCCESS", metadata,
    },
    select: { id: true },
  });
}
