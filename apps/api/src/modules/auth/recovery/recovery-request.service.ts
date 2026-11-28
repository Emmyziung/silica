import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

import { z } from "zod";

import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  EmailOutboxKind,
} from "../../../generated/prisma/enums.js";
import { buildPlatformAuthenticationLink, buildTenantAuthenticationLink } from "../../email/email-link.js";
import { emailOutboxService, type EmailOutboxService } from "../../email/email-outbox.service.js";
import { userEmailSchema } from "../../users/user-identity.schema.js";
import {
  authenticationChallengeService,
  type AuthenticationChallengeService,
} from "../challenges/authentication-challenge.service.js";
import { authenticationFlowService, type AuthenticationFlowService } from "../flows/authentication-flow.service.js";
import {
  recoveryRequestRepository,
  type RecoveryRequestRepository,
  type RecoveryScope,
} from "./recovery-request.repository.js";

const recoveryRequestSchema = z.object({ email: userEmailSchema }).strict();
const ACCEPTED_RESPONSE = Object.freeze({ status: "RECOVERY_REQUEST_ACCEPTED" as const });
const RESPONSE_FLOOR_MILLISECONDS = 150;

interface RecoveryRequestDependencies {
  repository: Pick<RecoveryRequestRepository, "request">;
  flows: Pick<AuthenticationFlowService, "issue">;
  challenges: Pick<AuthenticationChallengeService, "issueToken">;
  outbox: Pick<EmailOutboxService, "enqueue">;
}

export class RecoveryRequestService {
  constructor(private readonly dependencies: RecoveryRequestDependencies = {
    repository: recoveryRequestRepository,
    flows: authenticationFlowService,
    challenges: authenticationChallengeService,
    outbox: emailOutboxService,
  }) {}

  async request(input: unknown, scope: RecoveryScope): Promise<typeof ACCEPTED_RESPONSE> {
    const { email } = recoveryRequestSchema.parse(input);
    const startedAt = performance.now();
    await this.dependencies.repository.request(scope, email, new Date(), async (recipient, transaction) => {
      const flow = await this.dependencies.flows.issue({
        userId: recipient.id,
        schoolId: scope.schoolId,
        purpose: AuthenticationFlowPurpose.ACCOUNT_RECOVERY,
      }, transaction);
      const challenge = await this.dependencies.challenges.issueToken({
        flowId: flow.id,
        flowExpiresAt: flow.expiresAt,
        userId: recipient.id,
        schoolId: scope.schoolId,
        purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY,
        target: recipient.email,
      }, transaction);
      const secrets = {
        challengeId: challenge.id,
        challengeSecret: challenge.secret,
        flowId: flow.id,
        flowToken: flow.token,
      };
      const recoveryUrl = scope.schoolId === null
        ? buildPlatformAuthenticationLink("reset-password", secrets)
        : buildTenantAuthenticationLink(scope.schoolSlug, "reset-password", secrets);
      await this.dependencies.outbox.enqueue({
        schoolId: scope.schoolId,
        userId: recipient.id,
        kind: EmailOutboxKind.PASSWORD_RECOVERY,
        recipientEmail: recipient.email,
        templateModel: { recoveryUrl },
      }, transaction);
      await transaction.securityEvent.create({
        data: {
          subjectUserId: recipient.id,
          schoolId: scope.schoolId,
          eventType: "authentication.recovery_requested",
          outcome: "SUCCESS",
        },
      });
    });

    const remaining = RESPONSE_FLOOR_MILLISECONDS - (performance.now() - startedAt);
    if (remaining > 0) {
      await setTimeout(remaining);
    }
    return ACCEPTED_RESPONSE;
  }
}

export const recoveryRequestService = new RecoveryRequestService();
