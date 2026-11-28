import { z } from "zod";

import { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import {
  authenticationFlowService,
  type AuthenticationFlowService,
  type IssuedAuthenticationFlow,
} from "../flows/authentication-flow.service.js";
import { assertRecentAuthentication } from "../mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import {
  factorManagementRepository,
  type FactorManagementRepository,
  type FactorSummary,
} from "./factor-management.repository.js";

interface FactorManagementServiceDependencies {
  flowService: Pick<AuthenticationFlowService, "issue">;
  now: () => Date;
  repository: Pick<FactorManagementRepository,
    "beginEnrollment" | "list" | "removePasskey" | "removeTotp" | "regenerateRecoveryCodes"
  >;
}

const defaultDependencies: FactorManagementServiceDependencies = {
  flowService: authenticationFlowService,
  now: () => new Date(),
  repository: factorManagementRepository,
};

export class FactorManagementService {
  constructor(
    private readonly dependencies: FactorManagementServiceDependencies =
      defaultDependencies,
  ) {}

  async list(context: AuthenticatedRequestContext): Promise<FactorSummary> {
    return this.dependencies.repository.list(context);
  }

  async beginEnrollment(
    context: AuthenticatedRequestContext,
  ): Promise<IssuedAuthenticationFlow> {
    const now = this.dependencies.now();
    assertRecentAuthentication(context, now);

    return this.dependencies.repository.beginEnrollment(context, now, (transaction) =>
      this.dependencies.flowService.issue({
        userId: context.userId,
        schoolId: context.schoolId,
        sessionId: context.sessionId,
        purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
        passwordAuthenticatedAt: new Date(context.passwordAuthenticatedAt),
      }, transaction),
    );
  }

  async removePasskey(
    context: AuthenticatedRequestContext,
    passkeyId: unknown,
  ) {
    const now = this.dependencies.now();
    assertRecentAuthentication(context, now);

    return this.dependencies.repository.removePasskey(
      context,
      z.uuid().parse(passkeyId),
      now,
    );
  }

  async removeTotp(context: AuthenticatedRequestContext) {
    const now = this.dependencies.now();
    assertRecentAuthentication(context, now);
    return this.dependencies.repository.removeTotp(context, now);
  }

  async regenerateRecoveryCodes(context: AuthenticatedRequestContext) {
    const now = this.dependencies.now();
    assertRecentAuthentication(context, now);
    return this.dependencies.repository.regenerateRecoveryCodes(context, now);
  }
}

export const factorManagementService = new FactorManagementService();
