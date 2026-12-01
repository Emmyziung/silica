import type { UserRole, UserStatus } from "../../../generated/prisma/enums.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError, ForbiddenError } from "../../../shared/errors/http-errors.js";
import { TenantUserInvitationDeniedError, TenantUserInvitationUnavailableError } from "../../tenant-users/tenant-user.errors.js";
import { tenantUserService } from "../../tenant-users/tenant-user.service.js";
import type { AcademicAuditActor } from "../academic-audit.js";
import { lockAcademicAccount, requireAcademicRecord, writeAcademicRecord } from "../academic-transaction.js";
import type { AcademicPage } from "../academic.schema.js";
import { AcademicStaffRepository } from "./academic-staff.repository.js";
import type { AcademicStaffInput } from "./academic-staff.schema.js";

export function requireEligibleTeachingAccount({ role, status }: { role: UserRole; status: UserStatus }) {
  if ((role !== "TEACHER" && role !== "SCHOOL_ADMIN") || status === "SUSPENDED") {
    throw new ConflictError({ message: "The account is not eligible for teaching assignments." });
  }
}

export function createAcademicStaff(schoolId: string, input: AcademicStaffInput) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicStaffRepository(db, schoolId);
    requireEligibleTeachingAccount(requireAcademicRecord(await lockAcademicAccount(db, schoolId, input.userId)));
    return repository.create(input);
  });
}

export async function inviteAcademicTeacher(actor: AcademicAuditActor & { sessionId: string }, email: string, displayName: string) {
  let staffId: string | undefined;
  try {
    await tenantUserService.invite({ email, role: "TEACHER" }, {
      actorUserId: actor.userId, schoolId: actor.schoolId, sessionId: actor.sessionId,
    }, { kind: "staff", attach: async (userId, db) => {
      const staff = await new AcademicStaffRepository(db, actor.schoolId).create({ userId, displayName });
      staffId = staff.id;
    } });
  } catch (error: unknown) {
    if (error instanceof TenantUserInvitationDeniedError) throw new ForbiddenError();
    if (error instanceof TenantUserInvitationUnavailableError) throw new ConflictError({ message: "That email address already belongs to a school account." });
    throw error;
  }
  if (!staffId) throw new Error("The new teacher profile was not created.");
  return { id: staffId, displayName };
}

export function getAcademicStaff(schoolId: string, id: string) {
  return withTenantTransaction(schoolId, async (db) =>
    requireAcademicRecord(await new AcademicStaffRepository(db, schoolId).staff(id)),
  );
}

export function listAcademicStaff(schoolId: string, page: AcademicPage) {
  return withTenantTransaction(schoolId, (db) => new AcademicStaffRepository(db, schoolId).list(page), "RepeatableRead");
}

export function renameAcademicStaff(schoolId: string, id: string, displayName: string) {
  return writeAcademicRecord(schoolId, async (db) => {
    const repository = new AcademicStaffRepository(db, schoolId);
    requireAcademicRecord(await repository.staff(id));
    return repository.rename(id, displayName);
  });
}
