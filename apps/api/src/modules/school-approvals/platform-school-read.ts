import type { Prisma } from "../../generated/prisma/client.js";
import type { SchoolStatus } from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { NotFoundError } from "../../shared/errors/http-errors.js";
import { pageWindow, type AcademicPage } from "../academic/academic.schema.js";
import type { AuthenticatedRequestContext } from "../auth/sessions/session.types.js";
import { assertPlatformAdministrator } from "./school-application.service.js";

const schoolSummary = { id: true, slug: true, name: true, status: true, timezone: true, createdAt: true,
  initialAdministrator: { select: { email: true, status: true, emailVerifiedAt: true } },
} satisfies Prisma.SchoolSelect;

const eventFields = { id: true, eventType: true, outcome: true, createdAt: true,
  actorUser: { select: { email: true, role: true } },
} satisfies Prisma.SecurityEventSelect;

const allowedEvents = ["school.registration_created", "school.registration_email_verified", "school.registration_email_resent",
  "school.approved", "school.rejected", "school.reopening_requested", "school.reopened", "school.reopening_closed",
  "school.suspended", "school.reactivated", "school.decision_email_resent", "academic.credit_granted",
  "authentication.password_rejected", "authentication.password_verified", "authentication.mfa_verified",
  "authentication.factor_changed", "authentication.recovery_requested", "authentication.password_reset"];

export async function listPlatformSchools(actor: AuthenticatedRequestContext, query: AcademicPage & {
  status?: SchoolStatus | undefined; search?: string | undefined; queue?: "reopening" | undefined;
}) {
  assertPlatformAdministrator(actor);
  const search = query.search?.trim();
  const base: Prisma.SchoolWhereInput = search ? { OR: [{ name: { contains: search, mode: "insensitive" } },
    { slug: { contains: search, mode: "insensitive" } }] } : {};
  const reopening: Prisma.SchoolWhereInput = { status: "REJECTED", applicationRejections: { some: {
    requestedAt: { not: null }, resolvedAt: null,
  } } };
  const where: Prisma.SchoolWhereInput = { AND: [base,
    ...(query.status ? [{ status: query.status }] : []), ...(query.queue ? [reopening] : [])] };
  return managementDatabase.$transaction(async (transaction) => {
    const records = await transaction.school.findMany({ where, select: schoolSummary, ...pageWindow(query),
      orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const total = await transaction.school.count({ where });
    const statuses = await transaction.school.groupBy({ by: ["status"], where: base, _count: true });
    const reopeningCount = await transaction.school.count({ where: { AND: [base, reopening] } });
    return { records, total, statuses: Object.fromEntries(statuses.map(({ status, _count }) => [status, _count])), reopeningCount };
  }, { isolationLevel: "RepeatableRead" });
}

export async function platformSchoolDetail(actor: AuthenticatedRequestContext, schoolId: string) {
  assertPlatformAdministrator(actor);
  const school = await managementDatabase.school.findUnique({ where: { id: schoolId }, select: { ...schoolSummary,
    applicationRejections: { take: 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, reason: true, createdAt: true, requestedAt: true, requestNote: true, resolvedAt: true } },
  } });
  if (!school) throw new NotFoundError();
  const { applicationRejections, ...summary } = school;
  return { ...summary, rejection: applicationRejections[0] ?? null };
}

export async function listPlatformSchoolEvents(actor: AuthenticatedRequestContext, schoolId: string,
  query: AcademicPage & { eventType?: string | undefined }) {
  assertPlatformAdministrator(actor);
  const where = { schoolId, eventType: { in: query.eventType ? allowedEvents.filter((type) => type === query.eventType) : allowedEvents } };
  return managementDatabase.$transaction(async (transaction) => {
    if (!await transaction.school.findUnique({ where: { id: schoolId }, select: { id: true } })) throw new NotFoundError();
    const records = await transaction.securityEvent.findMany({ where, select: eventFields, ...pageWindow(query),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return { records, total: await transaction.securityEvent.count({ where }) };
  }, { isolationLevel: "RepeatableRead" });
}
