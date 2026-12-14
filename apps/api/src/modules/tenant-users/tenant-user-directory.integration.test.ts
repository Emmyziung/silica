import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";

import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { withTenantTransaction, type TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { errorHandler } from "../../middleware/error-handler.js";
import { requestLogger } from "../../middleware/request-logger.js";
import { createTenantUserRouter } from "./tenant-user.routes.js";

const fixture = vi.hoisted(() => ({ transaction: undefined as TenantTransaction | undefined }));

vi.mock("../../infrastructure/database/tenant-transaction.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../infrastructure/database/tenant-transaction.js")>();
  return {
    ...actual,
    withTenantTransaction<T>(schoolId: string, operation: (transaction: TenantTransaction) => Promise<T>) {
      return fixture.transaction ? operation(fixture.transaction) : actual.withTenantTransaction(schoolId, operation);
    },
  };
});

afterAll(disconnectDatabase);

describe("tenant staff directory", () => {
  it("paginates and filters only same-school staff accounts for authenticated administrators", async () => {
    const school = await managementDatabase.school.create({ data: {
      status: "ACTIVE", name: "Staff directory school", slug: `directory-${randomUUID()}`, timezone: "Africa/Lagos",
    } });
    const outside = await managementDatabase.school.create({ data: {
      status: "ACTIVE", name: "Other staff directory school", slug: `directory-${randomUUID()}`, timezone: "Africa/Lagos",
    } });
    const rollback = new Error("Roll back directory fixtures");
    try {
      await expect(withTenantTransaction(school.id, async (transaction) => {
        const administrator = await transaction.user.create({ data: {
          schoolId: school.id, role: "SCHOOL_ADMIN", email: "admin@example.test", normalizedEmail: "admin@example.test",
        } });
        const teacher = await transaction.user.create({ data: {
          schoolId: school.id, role: "TEACHER", email: "invited@example.test", normalizedEmail: "invited@example.test",
        } });
        const staff = await transaction.academicStaff.create({
          data: { schoolId: school.id, userId: teacher.id, displayName: "Invited teacher" },
        });
        await transaction.user.create({ data: {
          schoolId: school.id, role: "STUDENT", email: "student@example.test", normalizedEmail: "student@example.test",
          username: "student", normalizedUsername: "student",
        } });
        fixture.transaction = transaction;
        try {
          const api = (role: "SCHOOL_ADMIN" | "TEACHER" | null) => {
            const app = express();
            app.use(requestLogger, (req, _res, next) => {
              Object.defineProperty(req, "tenant", { value: { id: school.id } });
              next();
            });
            app.use("/api/v1", createTenantUserRouter(() => "http://localhost:3000", (req, _res, next) => {
              if (role) Object.defineProperty(req, "auth", { value: { schoolId: school.id, userId: administrator.id, role } });
              next();
            }));
            app.use(errorHandler);
            return request(app);
          };
          const admin = api("SCHOOL_ADMIN");
          await api(null).get("/api/v1/users").expect(401);
          await api("TEACHER").get("/api/v1/users").expect(403);
          await admin.get(`/api/v1/users?schoolId=${outside.id}`).expect(400);
          await admin.get("/api/v1/users?role=STUDENT").expect(400);
          const page1 = await admin.get("/api/v1/users?pageSize=1").expect(200);
          const page2 = await admin.get("/api/v1/users?pageSize=1&page=2").expect(200);
          expect(page1.body.meta).toEqual({ page: 1, pageSize: 1, total: 2 });
          expect(page1.body.data).toHaveLength(1);
          expect(page2.body.data).toHaveLength(1);
          expect(new Set([page1.body.data[0].id, page2.body.data[0].id])).toEqual(new Set([administrator.id, teacher.id]));
          const filtered = await admin.get("/api/v1/users?role=TEACHER&status=INVITED").expect(200);
          expect(filtered.body.data).toEqual([{
            id: teacher.id, role: "TEACHER", status: "INVITED", email: teacher.email, username: null,
            createdAt: teacher.createdAt.toISOString(), lastLoginAt: null,
            academicStaff: { id: staff.id, displayName: staff.displayName },
          }]);
        } finally {
          fixture.transaction = undefined;
        }
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      await managementDatabase.school.deleteMany({ where: { id: { in: [school.id, outside.id] } } });
    }
  });
});
