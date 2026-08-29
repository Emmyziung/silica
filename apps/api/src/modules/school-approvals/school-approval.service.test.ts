import { describe, expect, it, vi } from "vitest";

import { SchoolApprovalService } from "./school-approval.service.js";

const ACTOR_ID = "0d16669c-03dc-407f-a25a-7100c77f728c";
const SESSION_ID = "12dbb227-807a-42d0-bf58-6ddc5757f51b";
const SCHOOL_ID = "ee87a59c-8a9f-4f09-9183-704299ace421";
const NOW = new Date("2026-08-29T14:00:00.000Z");

describe("school approval service", () => {
  it("passes only internal IDs and the server clock to database authorization", async () => {
    const approve = vi.fn().mockResolvedValue({ schoolId: SCHOOL_ID });
    const service = new SchoolApprovalService({
      now: () => NOW,
      repository: { approve },
    });

    await expect(
      service.approve({
        actorUserId: ACTOR_ID,
        sessionId: SESSION_ID,
        schoolId: SCHOOL_ID,
      }),
    ).resolves.toEqual({ schoolId: SCHOOL_ID });
    expect(approve).toHaveBeenCalledWith({
      actorUserId: ACTOR_ID,
      sessionId: SESSION_ID,
      schoolId: SCHOOL_ID,
      approvedAt: NOW,
    });
  });

  it("rejects caller-supplied privilege fields", async () => {
    const approve = vi.fn();
    const service = new SchoolApprovalService({
      now: () => NOW,
      repository: { approve },
    });

    await expect(
      service.approve({
        actorUserId: ACTOR_ID,
        sessionId: SESSION_ID,
        schoolId: SCHOOL_ID,
        role: "PLATFORM_ADMIN",
      }),
    ).rejects.toThrow();
    expect(approve).not.toHaveBeenCalled();
  });
});
