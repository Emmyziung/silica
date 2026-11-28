import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { RequestHandler } from "express";
import { UserRole } from "../../generated/prisma/enums.js";

import { createApp } from "../../app.js";
import type { SchoolRepository } from "./school.repository.js";
import type { ResolvableSchool } from "./school.types.js";

const activeSchool: ResolvableSchool = {
  id: "6a06ab81-e448-48e9-a5e5-44e6d07683b0",
  name: "Greenfield School",
  slug: "greenfield",
  timezone: "Africa/Lagos",
};

const authenticateTeacher: RequestHandler = (request, _response, next) => {
  Object.defineProperty(request, "auth", {
    value: Object.freeze({
      sessionId: "2e62c838-0be3-4455-b98e-e34d12d93f64",
      userId: "d3a9d266-1db8-4dc0-8e7e-b6933cc9c77f",
      schoolId: activeSchool.id,
      role: UserRole.TEACHER,
      passwordAuthenticatedAt: "2026-09-01T10:00:00.000Z",
      mfaAuthenticatedAt: null,
    }),
  });
  next();
};

function createRepository() {
  return {
    findActiveBySlug: vi.fn<SchoolRepository["findActiveBySlug"]>(),
  } satisfies SchoolRepository;
}

function createSchoolTestApp(options: Parameters<typeof createApp>[0]) {
  return createApp({ boundaryAudit: { record: async () => {} }, ...options });
}

describe("school tenant route", () => {
  it("returns the school resolved from the trusted development context", async () => {
    const schoolRepository = createRepository();
    schoolRepository.findActiveBySlug.mockResolvedValue(activeSchool);

    const response = await request(
      createSchoolTestApp({
        allowDevelopmentTenantHeader: true,
        schoolRepository,
        tenantAuthentication: authenticateTeacher,
      }),
    )
      .get("/api/v1/tenant?tenantId=forged-school")
      .set("x-request-id", "tenant-success-test")
      .set("x-school-slug", activeSchool.slug)
      .expect(200);

    expect(response.body).toEqual({ data: activeSchool });
    expect(schoolRepository.findActiveBySlug).toHaveBeenCalledExactlyOnceWith(
      activeSchool.slug,
    );
  });

  it("returns the same safe response for an unknown school", async () => {
    const schoolRepository = createRepository();
    schoolRepository.findActiveBySlug.mockResolvedValue(null);
    const record = vi.fn(async () => {});

    const response = await request(
      createSchoolTestApp({
        allowDevelopmentTenantHeader: true,
        schoolRepository,
        boundaryAudit: { record },
      }),
    )
      .get("/api/v1/tenant")
      .set("x-request-id", "tenant-unknown-test")
      .set("x-school-slug", "unknown-school")
      .expect(404);

    expect(response.body).toEqual({
      error: {
        code: "TENANT_NOT_FOUND",
        message: "The school could not be resolved.",
        requestId: "tenant-unknown-test",
      },
    });
    expect(record).toHaveBeenCalledExactlyOnceWith({
      reason: "tenant_unavailable", schoolId: null, address: expect.any(String),
    });
  });

  it("rejects malformed tenant headers before querying the database", async () => {
    const schoolRepository = createRepository();

    await request(
      createSchoolTestApp({
        allowDevelopmentTenantHeader: true,
        schoolRepository,
      }),
    )
      .get("/api/v1/tenant")
      .set("x-school-slug", "Invalid School Slug")
      .expect(404);

    expect(schoolRepository.findActiveBySlug).not.toHaveBeenCalled();
  });

  it("does not accept query parameters as tenant authorization", async () => {
    const schoolRepository = createRepository();

    await request(
      createSchoolTestApp({
        allowDevelopmentTenantHeader: true,
        schoolRepository,
      }),
    )
      .get("/api/v1/tenant?tenantId=greenfield")
      .expect(404);

    expect(schoolRepository.findActiveBySlug).not.toHaveBeenCalled();
  });

  it("disables the development tenant header when configured off", async () => {
    const schoolRepository = createRepository();

    await request(
      createSchoolTestApp({
        allowDevelopmentTenantHeader: false,
        schoolRepository,
      }),
    )
      .get("/api/v1/tenant")
      .set("x-school-slug", activeSchool.slug)
      .expect(404);

    expect(schoolRepository.findActiveBySlug).not.toHaveBeenCalled();
  });

  it("resolves production tenants from exactly one subdomain label", async () => {
    const schoolRepository = createRepository();
    schoolRepository.findActiveBySlug.mockResolvedValue(activeSchool);

    const app = createSchoolTestApp({
      allowDevelopmentTenantHeader: false,
      schoolRepository,
      tenantBaseDomain: "schools.example.test",
      tenantAuthentication: authenticateTeacher,
    });

    await request(app)
      .get("/api/v1/tenant")
      .set("host", "greenfield.schools.example.test")
      .expect(200);
    await request(app)
      .get("/api/v1/tenant")
      .set("host", "nested.greenfield.schools.example.test")
      .expect(404);
    await request(app)
      .get("/api/v1/tenant")
      .set("host", "greenfield.attacker.example")
      .expect(404);

    expect(schoolRepository.findActiveBySlug).toHaveBeenCalledExactlyOnceWith(
      "greenfield",
    );
  });

  it("keeps public and platform namespaces outside tenant resolution", async () => {
    const schoolRepository = createRepository();
    const app = createSchoolTestApp({
      allowDevelopmentTenantHeader: false,
      schoolRepository,
      tenantBaseDomain: "schools.example.test",
    });

    await request(app).get("/api/v1/public/missing").expect(404);
    await request(app).get("/api/v1/platform/missing").expect(404);

    expect(schoolRepository.findActiveBySlug).not.toHaveBeenCalled();
  });
});
