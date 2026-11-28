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
