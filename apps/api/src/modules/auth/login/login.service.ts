import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationFlowPurpose,
  UserRole,
} from "../../../generated/prisma/enums.js";
import {
  authenticationFlowService,
  type AuthenticationFlowService,
} from "../flows/authentication-flow.service.js";
import {
  passwordAuthenticationService,
  type PasswordAuthenticationService,
} from "../password/password-authentication.service.js";
import {
  sessionService,
  type SessionService,
} from "../sessions/session.service.js";
import { InvalidLoginError } from "./login.errors.js";
import {
  loginRepository,
  type LoginRepository,
} from "./login.repository.js";
import { loginSchema } from "./login.schema.js";
import type {
  LockedLoginAccount,
  LoginResult,
} from "./login.types.js";

interface LoginServiceDependencies {
  flowService: Pick<AuthenticationFlowService, "issue">;
  now: () => Date;
  passwordService: Pick<PasswordAuthenticationService, "verify">;
  repository: LoginRepository;
  sessionService: Pick<SessionService, "issue">;
}

const defaultDependencies: LoginServiceDependencies = {
  flowService: authenticationFlowService,
  now: () => new Date(),
  passwordService: passwordAuthenticationService,
  repository: loginRepository,
  sessionService,
};

function isAdministrator(role: UserRole): boolean {
  return role === UserRole.PLATFORM_ADMIN || role === UserRole.SCHOOL_ADMIN;
}

function administratorHasRequiredEnrollment(
  account: LockedLoginAccount,
): boolean {
  return account.role === UserRole.PLATFORM_ADMIN
    ? account.passkeyCount >= 2
    : account.passkeyCount >= 1 || account.hasConfirmedTotp;
}

export class LoginService {
  constructor(
    private readonly dependencies: LoginServiceDependencies =
      defaultDependencies,
  ) {}

  async login(input: unknown, schoolId: string | null): Promise<LoginResult> {
    const login = loginSchema.parse(input);
    const credential = await this.dependencies.repository.findCredential(
      schoolId,
      login.identifier,
    );
    const passwordVerified = await this.dependencies.passwordService.verify(
      credential,
      login.password,
    );
    const authenticatedAt = this.dependencies.now();

    if (!passwordVerified || !credential) {
      await this.dependencies.repository.recordRejected(
        schoolId,
        credential,
        authenticatedAt,
      );
      throw new InvalidLoginError();
    }

    const result = await this.dependencies.repository.completeAfterPassword(
      { credential, authenticatedAt },
      (account, transaction) =>
        this.completeAuthentication(account, authenticatedAt, transaction),
    );

    if (!result) {
      throw new InvalidLoginError();
    }

    return Object.freeze(result);
  }

  private async completeAuthentication(
    account: LockedLoginAccount,
    passwordAuthenticatedAt: Date,
    transaction: Prisma.TransactionClient,
  ): Promise<LoginResult | null> {
    if (!isAdministrator(account.role)) {
      const session = await this.dependencies.sessionService.issue(
        {
          userId: account.userId,
          schoolId: account.schoolId,
          role: account.role,
          passwordAuthenticatedAt,
          mfaAuthenticatedAt: null,
          mfaMethod: null,
        },
        transaction,
      );

      return { status: "AUTHENTICATED", session };
    }

    const enrolled = administratorHasRequiredEnrollment(account);

    if (account.role === UserRole.PLATFORM_ADMIN && !enrolled) {
      return null;
    }

    const purpose = enrolled
      ? AuthenticationFlowPurpose.LOGIN
      : AuthenticationFlowPurpose.MFA_ENROLLMENT;
    const flow = await this.dependencies.flowService.issue(
      {
        userId: account.userId,
        schoolId: account.schoolId,
        purpose,
        passwordAuthenticatedAt,
      },
      transaction,
    );

    return {
      status: "PRE_AUTHENTICATION_REQUIRED",
      next: enrolled ? "MFA" : "MFA_ENROLLMENT",
      flow,
      availableFactors: Object.freeze({
        passkey: account.passkeyCount > 0,
        totp:
          account.role === UserRole.SCHOOL_ADMIN && account.hasConfirmedTotp,
        recoveryCode: account.unusedRecoveryCodeCount > 0,
      }),
    };
  }
}

export const loginService = new LoginService();
