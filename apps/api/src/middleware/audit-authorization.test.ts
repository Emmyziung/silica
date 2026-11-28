import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

import { ForbiddenError, ScopedResourceUnavailableError } from "../shared/errors/http-errors.js";
import { auditAuthorizationDenials } from "./audit-authorization.js";

const schoolId = "14673458-eb67-4cb4-a840-cd133bc17769";
const actorUserId = "8535ef4e-5ea2-4e3f-95c0-4d67e30b4df1";

describe("authorization denial audit", () => {
  it.each([
    [new ForbiddenError(), "authorization_denied"],
    [new ScopedResourceUnavailableError(), "tenant_resource_unavailable"],
  ] as const)("records only the trusted scope for %s", async (error, reason) => {
    const record = vi.fn(async () => {});
    const next = vi.fn((_error?: unknown) => {});
    const request = {
      auth: { schoolId, userId: actorUserId }, ip: "127.0.0.1", body: { schoolId: "untrusted", userId: "untrusted" },
    } as Request;
    await auditAuthorizationDenials({ record })(error, request, {} as Response, next);

    expect(next).toHaveBeenCalledExactlyOnceWith(error);
    expect(record).toHaveBeenCalledExactlyOnceWith({ reason, schoolId, actorUserId, address: "127.0.0.1" });
  });
});
