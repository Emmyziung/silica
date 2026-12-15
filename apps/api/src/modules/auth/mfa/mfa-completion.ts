import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationMfaMethod,
  AuthenticationFlowPurpose,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import type { IssuedSession } from "../sessions/session.types.js";
import { sessionService } from "../sessions/session.service.js";
import {
  SESSION_REVOCATION_REASONS,
} from "../sessions/session.constants.js";
import { revokeOtherSessionRecords } from "../sessions/session.repository.write.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { replaceRecoveryCodes } from "../recovery-codes/recovery-code.repository.js";
import {
  AUTHENTICATION_CLOCK_LEEWAY_MILLISECONDS,
  RECENT_AUTHENTICATION_MILLISECONDS,
} from "./mfa.constants.js";
import {
  consumeLockedMfaFlow,
  type LockedMfaFlow,
} from "./mfa-flow.repository.js";
import {
  FactorOperationDeniedError,
  RecentAuthenticationRequiredError,
} from "./mfa.errors.js";

export type MfaMethod = "PASSKEY" | "TOTP" | "RECOVERY_CODE";

export type MfaCompletionResult =
  | {
      status: "ADDITIONAL_PASSKEY_REQUIRED";
      remainingPasskeys: number;
    }
  | {
      status: "LOGIN_REQUIRED";
      recoveryCodes: readonly string[] | null;
    }
  | {
      status: "AUTHENTICATED";
      session: IssuedSession;
      recoveryCodes: readonly string[] | null;
      initialSchoolSetup?: true;
    };

function isRecent(timestamp: string, now: Date): boolean {
  const parsed = new Date(timestamp);
  const age = now.getTime() - parsed.getTime();

  return Number.isFinite(parsed.getTime()) &&
    age >= -AUTHENTICATION_CLOCK_LEEWAY_MILLISECONDS &&
    age <= RECENT_AUTHENTICATION_MILLISECONDS;
}

export function assertRecentAuthentication(
  context: AuthenticatedRequestContext,
  now: Date = new Date(),
): void {
  if (
    context.mfaAuthenticatedAt === null ||
    context.mfaMethod === null ||
    !isRecent(context.passwordAuthenticatedAt, now) ||
    !isRecent(context.mfaAuthenticatedAt, now) ||
    new Date(context.mfaAuthenticatedAt) < new Date(context.passwordAuthenticatedAt)
  ) {
    throw new RecentAuthenticationRequiredError();
  }
}

export async function completeMfaFlow(
  transaction: Prisma.TransactionClient,
  input: {
    flow: LockedMfaFlow;
    completedAt: Date;
    method: MfaMethod;
    currentContext: AuthenticatedRequestContext | null;
    factorChanged: boolean;
    passkeyCountAfter?: number;
  },
): Promise<MfaCompletionResult> {
  const { flow, completedAt } = input;
  let initialSchoolSetup: true | undefined;

  if (
    flow.purpose === AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP &&
    flow.userRole === UserRole.PLATFORM_ADMIN &&
    (input.passkeyCountAfter ?? flow.passkeyCount) < 2
  ) {
    return {
      status: "ADDITIONAL_PASSKEY_REQUIRED",
      remainingPasskeys: 2 - (input.passkeyCountAfter ?? flow.passkeyCount),
    };
  }

  if (flow.userStatus === UserStatus.PENDING_VERIFICATION) {
    if (
      flow.purpose !== AuthenticationFlowPurpose.MFA_ENROLLMENT ||
      flow.userRole !== UserRole.SCHOOL_ADMIN || flow.schoolId === null
    ) {
      throw new FactorOperationDeniedError();
    }

    const activated = await transaction.user.updateMany({
      where: {
        id: flow.userId,
        schoolId: flow.schoolId,
        role: UserRole.SCHOOL_ADMIN,
        status: UserStatus.PENDING_VERIFICATION,
      },
      data: { status: UserStatus.ACTIVE, updatedAt: completedAt },
    });

    if (activated.count !== 1) {
      throw new FactorOperationDeniedError();
    }
    const school = await transaction.school.findUnique({ where: { id: flow.schoolId }, select: { initialAdministratorId: true } });
    if (school?.initialAdministratorId === flow.userId) initialSchoolSetup = true;
  }

  if (input.factorChanged) {
    await transaction.$executeRaw`
      UPDATE "authentication_challenges" AS challenge
         SET "consumed_at" = GREATEST(challenge."created_at", ${completedAt})
        FROM "authentication_flows" AS other_flow
       WHERE challenge."flow_id" = other_flow."id"
         AND other_flow."user_id" = ${flow.userId}::uuid
         AND other_flow."school_id" IS NOT DISTINCT FROM ${flow.schoolId}::uuid
         AND other_flow."id" <> ${flow.id}::uuid
         AND challenge."consumed_at" IS NULL
    `;
    await transaction.$executeRaw`
      UPDATE "authentication_flows"
         SET "consumed_at" = GREATEST("created_at", ${completedAt})
       WHERE "user_id" = ${flow.userId}::uuid
         AND "school_id" IS NOT DISTINCT FROM ${flow.schoolId}::uuid
         AND "id" <> ${flow.id}::uuid
         AND "consumed_at" IS NULL
    `;
  }

  const provisionsRecoveryCodes =
    flow.purpose === AuthenticationFlowPurpose.MFA_ENROLLMENT ||
    flow.purpose === AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP;
  const recoveryCodes = provisionsRecoveryCodes && flow.unusedRecoveryCodeCount === 0
    ? await replaceRecoveryCodes(transaction, flow, completedAt)
    : null;

  await consumeLockedMfaFlow(transaction, flow, completedAt);

  if (flow.purpose === AuthenticationFlowPurpose.LOGIN) {
    await transaction.user.update({
      where: { id: flow.userId },
      data: { lastLoginAt: completedAt },
    });
  }

  await transaction.securityEvent.create({
    data: {
      schoolId: flow.schoolId,
      actorUserId: flow.userId,
      subjectUserId: flow.userId,
      sessionId: flow.sessionId,
      eventType: input.factorChanged
        ? "authentication.factor_changed"
        : "authentication.mfa_verified",
      outcome: "SUCCESS",
      metadata: { method: input.method, purpose: flow.purpose },
      createdAt: completedAt,
    },
  });

  if (
    flow.purpose === AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP &&
    (flow.requiresFreshLogin || !isRecent(flow.passwordAuthenticatedAt.toISOString(), completedAt))
  ) {
    return { status: "LOGIN_REQUIRED", recoveryCodes };
  }

  let session: IssuedSession;
  if (flow.sessionId === null) {
    session = await sessionService.issue(
      {
        userId: flow.userId,
        schoolId: flow.schoolId,
        role: flow.userRole,
        passwordAuthenticatedAt: flow.passwordAuthenticatedAt,
        mfaAuthenticatedAt: completedAt,
        mfaMethod: AuthenticationMfaMethod[input.method],
      },
      transaction,
    );
  } else {
    if (
      !input.currentContext ||
      input.currentContext.sessionId !== flow.sessionId ||
      input.currentContext.userId !== flow.userId ||
      input.currentContext.schoolId !== flow.schoolId ||
      input.currentContext.role !== flow.userRole
    ) {
      throw new FactorOperationDeniedError();
    }

    if (input.factorChanged) {
      await revokeOtherSessionRecords(
        transaction,
        input.currentContext,
        completedAt,
        SESSION_REVOCATION_REASONS.SECURITY_CREDENTIAL_CHANGED,
      );
    }

    session = await sessionService.rotate(
      input.currentContext,
      {
        passwordAuthenticatedAt: flow.passwordAuthenticatedAt,
        mfaAuthenticatedAt: completedAt,
        mfaMethod: AuthenticationMfaMethod[input.method],
      },
      transaction,
    );
  }

  return {
    status: "AUTHENTICATED",
    session,
    recoveryCodes,
    ...(initialSchoolSetup ? { initialSchoolSetup } : {}),
  };
}
