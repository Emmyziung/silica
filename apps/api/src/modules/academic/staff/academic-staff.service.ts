import type { UserRole, UserStatus } from "../../../generated/prisma/enums.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { ConflictError } from "../../../shared/errors/http-errors.js";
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
