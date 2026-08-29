import { z } from "zod";

import {
  schoolApprovalRepository,
  type SchoolApprovalRepository,
} from "./school-approval.repository.js";

const approvalInputSchema = z
  .object({
    actorUserId: z.uuid(),
    sessionId: z.uuid(),
    schoolId: z.uuid(),
  })
  .strict();

interface SchoolApprovalServiceDependencies {
  now: () => Date;
  repository: SchoolApprovalRepository;
}

const defaultDependencies: SchoolApprovalServiceDependencies = {
  now: () => new Date(),
  repository: schoolApprovalRepository,
};

/**
 * This service is intentionally not routed until Modules 4 and 5 can supply an
 * authenticated session and a verified passkey step-up.
 */
export class SchoolApprovalService {
  constructor(
    private readonly dependencies: SchoolApprovalServiceDependencies =
      defaultDependencies,
  ) {}

  async approve(input: unknown): Promise<{ schoolId: string }> {
    const approval = approvalInputSchema.parse(input);

    return this.dependencies.repository.approve({
      ...approval,
      approvedAt: this.dependencies.now(),
    });
  }
}

export const schoolApprovalService = new SchoolApprovalService();
