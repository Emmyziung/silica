import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import type { UserRole } from "../../../generated/prisma/enums.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { AuthenticatedRequestContext } from "../../auth/sessions/session.types.js";
import { TenantUserInvitationDeniedError, TenantUserInvitationUnavailableError } from "../../tenant-users/tenant-user.errors.js";
import { tenantUserService } from "../../tenant-users/tenant-user.service.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { lockEditableTerm } from "../periods/academic-period.service.js";
import { AcademicStudentRepository } from "./academic-student.repository.js";

type StaffContactActor = AcademicAuditActor & { role: UserRole };

async function linkGuardian(db: TenantTransaction, actor: AcademicAuditActor, studentId: string, guardianUserId: string) {
  const where = { schoolId_studentId: { schoolId: actor.schoolId, studentId } };
  const previous = await db.academicGuardianLink.findUnique({ where, select: { guardianUserId: true } });
  if (previous?.guardianUserId === guardianUserId) return;
  await db.academicGuardianLink.upsert({ where, create: { schoolId: actor.schoolId, studentId, guardianUserId },
    update: { guardianUserId }, select: { studentId: true } });
  await auditAcademicAction(db, actor, "academic.guardian_linked", "STUDENT", studentId, { guardianUserId });
}

async function guardianSetup(db: TenantTransaction, actor: AcademicAuditActor, studentId: string) {
  const student = requireAcademicRecord(await new AcademicStudentRepository(db, actor.schoolId).lockStudent(studentId));
  if (student.archivedAt || !student.parentEmail) throw new ConflictError({ message: "Provide a parent email on an active student profile first." });
  const account = await db.user.findFirst({ where: { schoolId: actor.schoolId, normalizedEmail: student.parentEmail },
    select: { id: true, role: true, status: true } });
  if (account && (account.role !== "GUARDIAN" || (account.status !== "ACTIVE" && account.status !== "INVITED"))) {
    throw new ConflictError({ message: "This email is already used by an account that cannot receive parent access." });
  }
  return { email: student.parentEmail, account };
}

export async function approveGuardianAccess(actor: AcademicAuditActor & { sessionId: string }, studentId: string) {
  const useExistingAccount = () => writeAcademicRecord(actor.schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const { account, email } = await guardianSetup(db, actor, studentId);
    if (account) await linkGuardian(db, actor, studentId, account.id);
    return { account, email };
  });
  const { account, email } = await useExistingAccount();
  if (account) return { linked: true, invited: false };

  try {
    await tenantUserService.invite({ email, role: "GUARDIAN" }, {
      actorUserId: actor.userId, schoolId: actor.schoolId, sessionId: actor.sessionId,
    }, { kind: "guardian", attach: async (guardianUserId, db) => {
      const pending = await guardianSetup(db, actor, studentId);
      if (pending.email !== email || pending.account?.id !== guardianUserId) {
        throw new ConflictError({ message: "The parent email changed. Review the student profile and try again." });
      }
      await linkGuardian(db, actor, studentId, guardianUserId);
    } });
    return { linked: true, invited: true };
  } catch (error: unknown) {
    if (error instanceof TenantUserInvitationDeniedError) throw new ForbiddenError();
    if (!(error instanceof TenantUserInvitationUnavailableError)) throw error;
    if ((await useExistingAccount()).account) return { linked: true, invited: false };
    throw new ConflictError({ message: "The parent invitation could not be created." });
  }
}

export async function unlinkGuardian(db: TenantTransaction, actor: AcademicAuditActor, studentId: string) {
  const removed = await db.academicGuardianLink.deleteMany({ where: { schoolId: actor.schoolId, studentId } });
  if (removed.count) await auditAcademicAction(db, actor, "academic.guardian_unlinked", "STUDENT", studentId, {});
}

export function revokeGuardianAccess(actor: AcademicAuditActor, studentId: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    requireAcademicRecord(await new AcademicStudentRepository(db, actor.schoolId).lockStudent(studentId));
    await unlinkGuardian(db, actor, studentId);
    return { linked: false };
  });
}

async function requireClassContactAccess(db: TenantTransaction, actor: StaffContactActor, termId: string, classId: string) {
  if (actor.role === "SCHOOL_ADMIN") return requireActiveAcademicAdmin(db, actor);
  const { schoolId, userId } = actor;
  const account = await lockAcademicAccount(db, schoolId, userId);
  const assignment = account?.role === "TEACHER" && account.status === "ACTIVE" && await db.academicTeachingAssignment.findFirst({
    where: { schoolId, termId, classId, endedAt: null, subjectOfferingId: null, staff: { userId } }, select: { id: true },
  });
  if (!assignment) throw new ForbiddenError({ message: "Only the class teacher or school admin can manage parent contact details." });
}

export async function updateParentEmail(db: TenantTransaction, actor: AcademicAuditActor, studentId: string, before: string | null, after: string | null) {
  if (before === after) return;
  await unlinkGuardian(db, actor, studentId);
  await auditAcademicAction(db, actor, "academic.parent_email_changed", "STUDENT", studentId, { before: Boolean(before), after: Boolean(after) });
}

export function listClassContacts(actor: StaffContactActor, termId: string, classId: string) {
  const { schoolId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    await requireClassContactAccess(db, actor, termId, classId);
    return db.academicEnrollment.findMany({ where: { schoolId, termId, classId, endedAt: null },
      orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { id: "asc" }],
      select: { id: true, student: { select: { id: true, admissionNumber: true, firstName: true, middleName: true, lastName: true, parentEmail: true } } },
    });
  }, "RepeatableRead");
}

export function listAssignedContactClasses(actor: StaffContactActor, termId: string) {
  const { schoolId, userId } = actor;
  return withTenantTransaction(schoolId, async (db) => {
    const assignments = await db.academicTeachingAssignment.findMany({
      where: { schoolId, termId, endedAt: null, subjectOfferingId: null, staff: { userId } },
      select: { classroom: { select: { id: true, name: true, _count: { select: {
        enrollments: { where: { schoolId, termId, endedAt: null, student: { parentEmail: null } } },
      } } } } }, orderBy: { classroom: { name: "asc" } },
    });
    return assignments.map(({ classroom: { _count, ...classroom } }) => ({ ...classroom, missingParentEmails: _count.enrollments }));
  });
}

export function setClassContact(actor: StaffContactActor, termId: string, classId: string, enrollmentId: string, email: string | null) {
  const { schoolId } = actor;
  return writeAcademicRecord(schoolId, async (db) => {
    await lockEditableTerm(db, schoolId, termId);
    await requireClassContactAccess(db, actor, termId, classId);
    const { studentId } = requireAcademicRecord(await db.academicEnrollment.findFirst({ where: {
      id: enrollmentId, schoolId, termId, classId, endedAt: null, term: { status: "ACTIVE" },
    }, select: { studentId: true } }));
    const repository = new AcademicStudentRepository(db, schoolId);
    const student = requireAcademicRecord(await repository.lockStudent(studentId));
    await updateParentEmail(db, actor, studentId, student.parentEmail, email);
    await repository.update(studentId, { parentEmail: email });
    return { parentEmail: email };
  });
}

const childFields = { id: true, firstName: true, middleName: true, lastName: true, admissionNumber: true } as const;

export function listGuardianStudents(actor: AuthenticatedRequestContext & { schoolId: string }) {
  return withTenantTransaction(actor.schoolId, (db) => db.academicStudent.findMany({
    where: { schoolId: actor.schoolId, guardianLink: { guardianUserId: actor.userId } },
    select: childFields, orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
  }));
}

export function listGuardianResults(actor: AuthenticatedRequestContext & { schoolId: string }, studentId: string) {
  const schoolId = actor.schoolId;
  return withTenantTransaction(schoolId, async (db) => {
    const student = requireAcademicRecord(await db.academicStudent.findFirst({
      where: { schoolId, id: studentId, guardianLink: { guardianUserId: actor.userId } }, select: childFields,
    }));
    const rows = await db.academicResult.findMany({ where: { schoolId, studentId, publications: { some: {} } },
      select: { id: true, enrollment: { select: { term: { select: { id: true, name: true, startsOn: true } }, classroom: { select: { name: true } } } },
        rules: { select: { offering: { select: { subject: { select: { name: true } } } } } },
        publications: { orderBy: { version: "desc" }, take: 1, select: { version: true, publishedAt: true, grade: true, totalHundredths: true } },
      }, orderBy: [{ enrollment: { term: { startsOn: "desc" } } }, { id: "asc" }],
    });
    return { student, results: rows.flatMap(({ id, enrollment, rules, publications: [publication] }) => publication ? [{
      id, term: enrollment.term.name, classroom: enrollment.classroom.name, subject: rules.offering.subject.name,
      version: publication.version, publishedAt: publication.publishedAt, grade: publication.grade, total: publication.totalHundredths / 100,
    }] : []) };
  }, "RepeatableRead");
}
