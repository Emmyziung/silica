import { AuthenticationFlowPurpose, UserRole } from "../../../generated/prisma/enums.js";
import {
  authenticationFlowService,
  type AuthenticationFlowService,
  type IssuedAuthenticationFlow,
} from "../flows/authentication-flow.service.js";
import { InvalidLoginError } from "../login/login.errors.js";
import {
  passwordAuthenticationService,
  type PasswordAuthenticationService,
} from "../password/password-authentication.service.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import {
  stepUpRepository,
  type StepUpRepository,
} from "./step-up.repository.js";
import { stepUpRequestSchema } from "./step-up.schema.js";

interface StepUpServiceDependencies {
  flowService: Pick<AuthenticationFlowService, "issue">;
  now: () => Date;
  passwordService: Pick<PasswordAuthenticationService, "verify">;
  repository: StepUpRepository;
}

const defaultDependencies: StepUpServiceDependencies = {
  flowService: authenticationFlowService,
  now: () => new Date(),
  passwordService: passwordAuthenticationService,
  repository: stepUpRepository,
};

export interface StepUpResult {
  flow: IssuedAuthenticationFlow;
  availableFactors: Readonly<{
    passkey: boolean;
    totp: boolean;
    recoveryCode: boolean;
  }>;
}

export class StepUpService {
  constructor(
    private readonly dependencies: StepUpServiceDependencies = defaultDependencies,
  ) {}

  async start(
    input: unknown,
    context: AuthenticatedRequestContext,
  ): Promise<StepUpResult> {
    const request = stepUpRequestSchema.parse(input);
    const authenticatedAt = this.dependencies.now();
    const result = await this.dependencies.repository.complete(
      context,
      authenticatedAt,
      async (account, transaction) => {
        const verified = await this.dependencies.passwordService.verify(
          account,
          request.password,
          transaction,
        );

        if (!verified) {
          await transaction.securityEvent.create({
            data: {
              schoolId: account.schoolId,
              actorUserId: account.userId,
              subjectUserId: account.userId,
              sessionId: context.sessionId,
              eventType: "authentication.step_up_password_rejected",
              outcome: "FAILURE",
              createdAt: authenticatedAt,
            },
          });
          return null;
        }

        const flow = await this.dependencies.flowService.issue(
          {
            userId: account.userId,
            schoolId: account.schoolId,
            sessionId: context.sessionId,
            purpose: AuthenticationFlowPurpose.STEP_UP,
            passwordAuthenticatedAt: authenticatedAt,
          },
          transaction,
        );
        const availableFactors = Object.freeze({
          passkey: account.passkeyCount > 0,
          totp:
            account.role === UserRole.SCHOOL_ADMIN && account.hasConfirmedTotp,
          recoveryCode: account.unusedRecoveryCodeCount > 0,
        });

        await transaction.securityEvent.create({
          data: {
            schoolId: account.schoolId,
            actorUserId: account.userId,
            subjectUserId: account.userId,
            sessionId: context.sessionId,
            eventType: "authentication.step_up_password_verified",
            outcome: "SUCCESS",
            createdAt: authenticatedAt,
          },
        });

        return { flow, availableFactors };
      },
    );

    if (!result) {
      throw new InvalidLoginError();
    }

    return Object.freeze(result);
  }
}

export const stepUpService = new StepUpService();
