import { z } from "zod";

import { UserRole, UserStatus } from "../../generated/prisma/enums.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { pageSchema, pageWindow } from "../academic/academic.schema.js";

const staffRole = z.enum([UserRole.SCHOOL_ADMIN, UserRole.TEACHER]);

export const userDirectoryQuery = pageSchema.extend({
  role: staffRole.optional(),
  status: z.enum(UserStatus).optional(),
});

export function listTenantStaffUsers(schoolId: string, query: z.infer<typeof userDirectoryQuery>) {
  return withTenantTransaction(schoolId, async (transaction) => {
    const where = {
      schoolId,
      role: query.role ?? { in: staffRole.options },
      ...(query.status === undefined ? {} : { status: query.status }),
    };
    const users = await transaction.user.findMany({
      where,
      ...pageWindow(query),
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: {
        id: true, email: true, username: true, role: true, status: true, createdAt: true, lastLoginAt: true,
        academicStaff: { where: { schoolId }, select: { id: true, displayName: true }, take: 1 },
      },
    });
    const total = await transaction.user.count({ where });
    const records = users.map(({ academicStaff: [profile], ...user }) => ({ ...user, academicStaff: profile ?? null }));
    return { records, total };
  }, "RepeatableRead");
}
