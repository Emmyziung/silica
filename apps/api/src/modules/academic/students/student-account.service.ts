import { z } from "zod";
import type { TenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { TenantUserInvitationDeniedError, TenantUserInvitationUnavailableError } from "../../tenant-users/tenant-user.errors.js";
import { tenantUserService } from "../../tenant-users/tenant-user.service.js";
import { studentUsernameSchema, userEmailSchema } from "../../users/user-identity.schema.js";
import { auditAcademicAction, type AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, requireActiveAcademicAdmin, writeAcademicRecord } from "../academic-transaction.js";
import { AcademicStudentRepository } from "./academic-student.repository.js";

export const studentAccountInput = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("invite"), email: userEmailSchema, username: studentUsernameSchema }),
  z.strictObject({ mode: z.literal("link"), email: userEmailSchema }),
]);

type AccountActor = AcademicAuditActor & { sessionId: string };

function invitationContext(actor: AccountActor) {
  return { actorUserId: actor.userId, schoolId: actor.schoolId, sessionId: actor.sessionId };
}

async function linkAccount(db: TenantTransaction, actor: AcademicAuditActor, studentId: string, userId: string) {
  const repository = new AcademicStudentRepository(db, actor.schoolId);
  const student = requireAcademicRecord(await repository.lockStudent(studentId));
  if (student.archivedAt) throw new ConflictError({ message: "Student access can only be granted from an active student profile." });
  if (student.userId === userId) return;
  if (student.userId) throw new ConflictError({ message: "Remove the current student account before linking a different one." });
  const account = await lockAcademicAccount(db, actor.schoolId, userId);
  if (account?.role !== "STUDENT" || !["ACTIVE", "INVITED"].includes(account.status)) {
    throw new ConflictError({ message: "An eligible student account could not be linked." });
  }
  await repository.update(studentId, { userId });
  await auditAcademicAction(db, actor, "academic.student_account_linked", "STUDENT", studentId, { userId });
}

export async function grantStudentAccess(actor: AccountActor, studentId: string, input: z.infer<typeof studentAccountInput>) {
  if (input.mode === "link") {
    await writeAcademicRecord(actor.schoolId, async (db) => {
      await requireActiveAcademicAdmin(db, actor);
      const account = await db.user.findFirst({ where: { schoolId: actor.schoolId, normalizedEmail: input.email,
        role: "STUDENT", status: { in: ["ACTIVE", "INVITED"] } }, select: { id: true } });
      if (!account) throw new ConflictError({ message: "An eligible student account could not be linked." });
      await linkAccount(db, actor, studentId, account.id);
    });
    return { linked: true, invited: false };
  }
  try {
    await tenantUserService.invite({ role: "STUDENT", email: input.email, username: input.username }, invitationContext(actor), {
      kind: "student", attach: (userId, db) => linkAccount(db, actor, studentId, userId),
    });
  } catch (error) {
    if (error instanceof TenantUserInvitationDeniedError) throw new ForbiddenError();
    if (error instanceof TenantUserInvitationUnavailableError) {
      throw new ConflictError({ message: "The student invitation could not be created. Check the email and username." });
    }
    throw error;
  }
  return { linked: true, invited: true };
}

export function revokeStudentAccess(actor: AcademicAuditActor, studentId: string) {
  return writeAcademicRecord(actor.schoolId, async (db) => {
    await requireActiveAcademicAdmin(db, actor);
    const repository = new AcademicStudentRepository(db, actor.schoolId);
    const student = requireAcademicRecord(await repository.lockStudent(studentId));
    if (student.userId) {
      await repository.update(studentId, { userId: null });
      await auditAcademicAction(db, actor, "academic.student_account_unlinked", "STUDENT", studentId, { userId: student.userId });
    }
    return { linked: false };
  });
}

export async function resendStudentActivation(actor: AccountActor, studentId: string) {
  const student = await withTenantTransaction(actor.schoolId, (db) => new AcademicStudentRepository(db, actor.schoolId).student(studentId));
  const userId = requireAcademicRecord(student?.userId ?? null);
  try {
    await tenantUserService.resendActivation(userId, invitationContext(actor), async (db) => {
      const current = await new AcademicStudentRepository(db, actor.schoolId).lockStudent(studentId);
      requireAcademicRecord(current?.userId === userId ? current : null);
      const account = await lockAcademicAccount(db, actor.schoolId, userId);
      requireAcademicRecord(account?.role === "STUDENT" ? account : null);
    });
  } catch (error) {
    if (error instanceof TenantUserInvitationDeniedError) throw new ForbiddenError();
    throw error;
  }
  return { queued: true };
}
