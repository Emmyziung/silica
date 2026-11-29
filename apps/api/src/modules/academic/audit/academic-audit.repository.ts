import { Prisma } from "../../../generated/prisma/client.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { pageWindow } from "../academic.schema.js";
import type { AcademicAuditQuery } from "./academic-audit.schema.js";
import { academicAuditActions, type AcademicAuditAction, type AcademicAuditEntityType } from "./academic-audit.types.js";

const legacyEntities: Partial<Record<AcademicAuditAction, [AcademicAuditEntityType, string]>> = {
  "academic.result_saved": ["RESULT", "resultId"],
  "academic.result_transferred": ["RESULT", "resultId"],
  "academic.result_submitted": ["RESULT", "resultId"],
  "academic.result_signed_off": ["RESULT", "resultId"],
  "academic.result_approved": ["RESULT", "resultId"],
  "academic.result_published": ["RESULT", "resultId"],
  "academic.result_review_policy_changed": ["SCHOOL", "schoolId"],
  "academic.result_cutoff_changed": ["TERM", "termId"],
  "academic.credit_granted": ["CREDIT_GRANT", "grantId"],
  "academic.credit_activated": ["STUDENT", "studentId"],
  "academic.credit_released": ["STUDENT", "studentId"],
};

const legacyEntityType = Prisma.sql`
  CASE
    WHEN event_type = 'academic.result_correction_requested' THEN
      CASE WHEN metadata ->> 'resultId' IS NULL THEN 'ENROLLMENT' ELSE 'RESULT' END
    ${Prisma.join(Object.entries(legacyEntities).map(([action, [type]]) =>
      Prisma.sql`WHEN event_type = ${action} THEN ${type}::text`), " ")}
  END
`;
const legacyEntityId = Prisma.sql`
  CASE
    WHEN event_type = 'academic.result_correction_requested' THEN COALESCE(metadata ->> 'resultId', metadata ->> 'enrollmentId')
    WHEN event_type = 'academic.result_review_policy_changed' THEN school_id::text
    ${Prisma.join(Object.entries(legacyEntities).filter(([action]) => action !== "academic.result_review_policy_changed")
      .map(([action, [, key]]) => Prisma.sql`WHEN event_type = ${action} THEN metadata ->> ${key}::text`), " ")}
  END
`;

interface AuditSummaryRow {
  id: string;
  actorUserId: string | null;
  action: AcademicAuditAction;
  entityType: AcademicAuditEntityType | null;
  entityId: string | null;
  occurredAtMs: number;
}

export function listAcademicAuditEvents(schoolId: string, query: AcademicAuditQuery) {
  const { action, entityType, entityId, from, to } = query;
  const { skip, take } = pageWindow(query);
  const source = Prisma.sql`
    WITH events AS (
      SELECT id, actor_user_id, event_type, created_at,
        COALESCE(entity_type, ${legacyEntityType}) AS subject_type,
        COALESCE(entity_id::text, ${legacyEntityId}) AS subject_id
      FROM public.security_events
      WHERE school_id = ${schoolId}::uuid
        AND event_type IN (${Prisma.join(action ? [action] : academicAuditActions)})
        ${entityId ? Prisma.sql`AND (entity_id = ${entityId}::uuid
          OR (entity_id IS NULL AND (${legacyEntityId}) = ${entityId}))` : Prisma.empty}
        ${from ? Prisma.sql`AND created_at >= ${from.toISOString()}::timestamptz` : Prisma.empty}
        ${to ? Prisma.sql`AND created_at < ${to.toISOString()}::timestamptz` : Prisma.empty}
    )
  `;
  const filters = Prisma.sql`
    WHERE true
      ${entityType ? Prisma.sql`AND subject_type = ${entityType}` : Prisma.empty}
  `;
  return withTenantTransaction(schoolId, async (db) => {
    const events = await db.$queryRaw<AuditSummaryRow[]>`
      ${source}
      SELECT id, actor_user_id AS "actorUserId", event_type AS action, subject_type AS "entityType", subject_id AS "entityId",
        (extract(epoch FROM created_at) * 1000)::double precision AS "occurredAtMs"
      FROM events ${filters} ORDER BY created_at DESC, id DESC OFFSET ${skip} LIMIT ${take}
    `;
    const [count] = await db.$queryRaw<{ total: bigint }[]>`${source} SELECT count(*) AS total FROM events ${filters}`;
    return { records: events.map(({ occurredAtMs, ...event }) => ({ ...event, occurredAt: new Date(occurredAtMs) })),
      total: Number(count?.total ?? 0) };
  }, "RepeatableRead");
}
