import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  SchoolStatus,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { lockSchoolStatus } from "../../../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import {
  digestOpaqueToken,
  parseOpaqueToken,
  secureDigestMatches,
} from "../../../shared/crypto/opaque-token.js";
import {
  digestAuthenticationChallengeTarget,
  digestTokenChallenge,
} from "../challenges/authentication-challenge.crypto.js";
import type { MfaFlowProof } from "./mfa-flow.schema.js";
import { RECENT_AUTHENTICATION_MILLISECONDS } from "./mfa.constants.js";
import { InvalidMfaFlowError } from "./mfa.errors.js";

export interface LockedMfaFlow {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  passwordAuthenticatedAt: Date;
  requiresFreshLogin: boolean;
  expiresAt: Date;
  userRole: UserRole;
  userStatus: UserStatus;
  email: string;
  passkeyCount: number;
  hasConfirmedTotp: boolean;
  unusedRecoveryCodeCount: number;
}

interface LockedMfaFlowRow extends Omit<
  LockedMfaFlow,
  | "passwordAuthenticatedAt"
  | "passkeyCount"
  | "hasConfirmedTotp"
  | "unusedRecoveryCodeCount"
> {
  passwordAuthenticatedAt: Date | null;
  tokenHash: Uint8Array;
  attemptCount: number;
  maxAttempts: number;
  consumedAt: Date | null;
}

interface LockedBootstrapChallenge {
  id: string;
  flowId: string;
  userId: string;
  schoolId: string | null;
  purpose: AuthenticationChallengePurpose;
  secretDigest: Uint8Array;
  targetDigest: Uint8Array;
  attemptCount: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface LockedMfaFlowInput {
  proof: MfaFlowProof;
  schoolId: string | null;
  sessionId: string | null;
  allowedPurposes: ReadonlySet<AuthenticationFlowPurpose>;
  at: Date;
}

const MFA_ATTEMPT_REJECTED = Symbol("MFA_ATTEMPT_REJECTED");
export type MfaAttemptRejected = typeof MFA_ATTEMPT_REJECTED;

export type MfaTransactionRunner = <T>(
  schoolId: string | null,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

const runMfaTransaction: MfaTransactionRunner = (schoolId, operation) =>
  schoolId === null
    ? managementDatabase.$transaction(operation)
    : withTenantTransaction(schoolId, operation);

function statusPermitsFlow(flow: LockedMfaFlowRow): boolean {
  if (
    flow.purpose === AuthenticationFlowPurpose.MFA_ENROLLMENT &&
    flow.userRole === UserRole.SCHOOL_ADMIN
  ) {
    return flow.userStatus === UserStatus.ACTIVE ||
      flow.userStatus === UserStatus.PENDING_VERIFICATION;
  }

  return flow.userStatus === UserStatus.ACTIVE;
}

async function rejectFlow(
  transaction: Prisma.TransactionClient,
  flow: LockedMfaFlowRow,
): Promise<MfaAttemptRejected> {
  if (!flow.consumedAt && flow.attemptCount < flow.maxAttempts) {
    await transaction.authenticationFlow.update({
      where: { id: flow.id },
      data: { attemptCount: { increment: 1 } },
    });
  }

  return MFA_ATTEMPT_REJECTED;
}

async function validateBootstrapProof(
  transaction: Prisma.TransactionClient,
  flow: LockedMfaFlowRow,
  proof: MfaFlowProof["bootstrap"],
  at: Date,
): Promise<MfaAttemptRejected | null> {
  if (flow.purpose !== AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP) {
    if (proof) {
      return MFA_ATTEMPT_REJECTED;
    }
    return null;
  }

  if (!proof) {
    return MFA_ATTEMPT_REJECTED;
  }

  const rows = await transaction.$queryRaw<LockedBootstrapChallenge[]>`
    SELECT
      "id", "flow_id" AS "flowId", "user_id" AS "userId",
      "school_id" AS "schoolId", "purpose",
      "secret_digest" AS "secretDigest", "target_digest" AS "targetDigest",
      "attempt_count" AS "attemptCount", "max_attempts" AS "maxAttempts",
      "expires_at" AS "expiresAt", "consumed_at" AS "consumedAt"
    FROM "authentication_challenges"
    WHERE "id" = ${proof.challengeId}::uuid
      AND "flow_id" = ${flow.id}::uuid
    FOR UPDATE
  `;
  const challenge = rows[0];
  const expectedTarget = digestAuthenticationChallengeTarget(flow.email);
  let candidateToken: string | null = null;

  try {
    candidateToken = parseOpaqueToken(proof.challengeToken);
  } catch {
    // Continue through the normal rejection path so the failed proof is
    // counted and committed instead of becoming an unmetered exception.
  }

  const secretMatches = challenge && candidateToken
    ? secureDigestMatches(
        challenge.secretDigest,
        digestTokenChallenge(
          {
            challengeId: challenge.id,
            flowId: challenge.flowId,
            userId: challenge.userId,
            schoolId: challenge.schoolId,
            purpose: challenge.purpose,
            targetDigest: challenge.targetDigest,
          },
          candidateToken,
        ),
      )
    : false;

  if (
    !challenge ||
    challenge.userId !== flow.userId ||
    challenge.schoolId !== flow.schoolId ||
    challenge.purpose !== AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP ||
    challenge.consumedAt !== null ||
    challenge.expiresAt <= at ||
    challenge.attemptCount >= challenge.maxAttempts ||
    !secureDigestMatches(challenge.targetDigest, expectedTarget) ||
    !secretMatches
  ) {
    if (
      challenge &&
      !challenge.consumedAt &&
      challenge.attemptCount < challenge.maxAttempts
    ) {
      await transaction.authenticationChallenge.update({
        where: { id: challenge.id },
        data: { attemptCount: { increment: 1 } },
      });
    }
    return MFA_ATTEMPT_REJECTED;
  }

  return null;
}

async function lockAndValidateFlow(
  transaction: Prisma.TransactionClient,
  input: LockedMfaFlowInput,
): Promise<LockedMfaFlow | MfaAttemptRejected> {
  if (
    input.schoolId !== null &&
    (await lockSchoolStatus(transaction, input.schoolId)) !== SchoolStatus.ACTIVE
  ) {
    return MFA_ATTEMPT_REJECTED;
  }

  const rows = await transaction.$queryRaw<LockedMfaFlowRow[]>`
    SELECT
      flow."id", flow."user_id" AS "userId",
      flow."school_id" AS "schoolId", flow."session_id" AS "sessionId",
      flow."purpose", flow."password_authenticated_at" AS "passwordAuthenticatedAt",
      flow."requires_fresh_login" AS "requiresFreshLogin",
      flow."token_hash" AS "tokenHash", flow."attempt_count" AS "attemptCount",
      flow."max_attempts" AS "maxAttempts", flow."expires_at" AS "expiresAt",
      flow."consumed_at" AS "consumedAt", actor."role" AS "userRole",
      actor."status" AS "userStatus", actor."normalized_email" AS "email"
    FROM "authentication_flows" AS flow
    JOIN "users" AS actor ON actor."id" = flow."user_id"
    WHERE flow."id" = ${input.proof.id}::uuid
      AND flow."school_id" IS NOT DISTINCT FROM ${input.schoolId}::uuid
      AND flow."session_id" IS NOT DISTINCT FROM ${input.sessionId}::uuid
    FOR UPDATE OF flow, actor
  `;
  const flow = rows[0];

  if (
    !flow ||
    !input.allowedPurposes.has(flow.purpose) ||
    flow.passwordAuthenticatedAt === null ||
    flow.consumedAt !== null ||
    flow.expiresAt <= input.at ||
    flow.attemptCount >= flow.maxAttempts ||
    (flow.userRole !== UserRole.PLATFORM_ADMIN && flow.userRole !== UserRole.SCHOOL_ADMIN) ||
    !statusPermitsFlow(flow)
  ) {
    return MFA_ATTEMPT_REJECTED;
  }

  const passwordAuthenticatedAt = flow.passwordAuthenticatedAt;

  let candidateToken: string;
  try {
    candidateToken = parseOpaqueToken(input.proof.token);
  } catch {
    return rejectFlow(transaction, flow);
  }

  if (!secureDigestMatches(flow.tokenHash, digestOpaqueToken(candidateToken))) {
    return rejectFlow(transaction, flow);
  }

  if (flow.sessionId !== null) {
    const sessions = await transaction.$queryRaw<{
      userId: string;
      schoolId: string | null;
      revokedAt: Date | null;
      idleExpiresAt: Date;
      absoluteExpiresAt: Date;
      mfaAuthenticatedAt: Date | null;
      mfaMethod: string | null;
    }[]>`
      SELECT "user_id" AS "userId", "school_id" AS "schoolId",
             "revoked_at" AS "revokedAt", "idle_expires_at" AS "idleExpiresAt",
             "absolute_expires_at" AS "absoluteExpiresAt",
             "mfa_authenticated_at" AS "mfaAuthenticatedAt", "mfa_method" AS "mfaMethod"
      FROM "sessions" WHERE "id" = ${flow.sessionId}::uuid
      FOR UPDATE
    `;
    const session = sessions[0];

    if (
      !session ||
      session.userId !== flow.userId ||
      session.schoolId !== flow.schoolId ||
      session.revokedAt !== null ||
      session.idleExpiresAt <= input.at ||
      session.absoluteExpiresAt <= input.at
    ) {
      return MFA_ATTEMPT_REJECTED;
    }

    if (flow.purpose === AuthenticationFlowPurpose.MFA_ENROLLMENT) {
      const cutoff = input.at.getTime() - RECENT_AUTHENTICATION_MILLISECONDS;
      if (
        passwordAuthenticatedAt.getTime() <= cutoff ||
        session.mfaMethod === null || session.mfaAuthenticatedAt === null ||
        session.mfaAuthenticatedAt < passwordAuthenticatedAt
      ) {
        return MFA_ATTEMPT_REJECTED;
      }
    }
  }

  const bootstrapValidation = await validateBootstrapProof(
    transaction,
    flow,
    input.proof.bootstrap,
    input.at,
  );

  if (bootstrapValidation === MFA_ATTEMPT_REJECTED) {
    return rejectFlow(transaction, flow);
  }

  const [passkeyCount, confirmedTotpCount, unusedRecoveryCodeCount] =
    await Promise.all([
      transaction.passkeyCredential.count({
        where: { userId: flow.userId, schoolId: flow.schoolId },
      }),
      transaction.totpCredential.count({
        where: {
          userId: flow.userId,
          schoolId: flow.schoolId,
          confirmedAt: { not: null },
        },
      }),
      transaction.recoveryCode.count({
        where: { userId: flow.userId, schoolId: flow.schoolId, usedAt: null },
      }),
    ]);

  return {
    id: flow.id,
    userId: flow.userId,
    schoolId: flow.schoolId,
    sessionId: flow.sessionId,
    purpose: flow.purpose,
    passwordAuthenticatedAt,
    requiresFreshLogin: flow.requiresFreshLogin,
    expiresAt: flow.expiresAt,
    userRole: flow.userRole,
    userStatus: flow.userStatus,
    email: flow.email,
    passkeyCount,
    hasConfirmedTotp: confirmedTotpCount > 0,
    unusedRecoveryCodeCount,
  };
}

export async function consumeLockedMfaFlow(
  transaction: Prisma.TransactionClient,
  flow: LockedMfaFlow,
  consumedAt: Date,
): Promise<void> {
  await transaction.authenticationChallenge.updateMany({
    where: { flowId: flow.id, consumedAt: null },
    data: { consumedAt },
  });
  const updated = await transaction.authenticationFlow.updateMany({
    where: { id: flow.id, consumedAt: null },
    data: { consumedAt },
  });

  if (updated.count !== 1) {
    throw new InvalidMfaFlowError();
  }
}

export async function rejectLockedMfaFlow(
  transaction: Prisma.TransactionClient,
  flow: Pick<LockedMfaFlow, "id" | "userId" | "schoolId" | "sessionId" | "purpose">,
  rejectedAt: Date,
  method: "PASSKEY" | "TOTP" | "RECOVERY_CODE",
): Promise<MfaAttemptRejected> {
  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "attempt_count" = LEAST("attempt_count" + 1, "max_attempts")
     WHERE "id" = ${flow.id}::uuid
       AND "consumed_at" IS NULL
       AND "attempt_count" < "max_attempts"
  `;
  await transaction.securityEvent.create({
    data: {
      schoolId: flow.schoolId,
      subjectUserId: flow.userId,
      sessionId: flow.sessionId,
      eventType: "authentication.mfa_rejected",
      outcome: "FAILURE",
      metadata: { method, purpose: flow.purpose },
      createdAt: rejectedAt,
    },
  });

  return MFA_ATTEMPT_REJECTED;
}

export class MfaFlowRepository {
  constructor(
    private readonly runTransaction: MfaTransactionRunner = runMfaTransaction,
  ) {}

  async inspect(input: LockedMfaFlowInput): Promise<LockedMfaFlow> {
    const result = await this.runTransaction(input.schoolId, (transaction) =>
      lockAndValidateFlow(transaction, input),
    );

    if (result === MFA_ATTEMPT_REJECTED) {
      throw new InvalidMfaFlowError();
    }

    return result;
  }

  async withLocked<T>(
    input: LockedMfaFlowInput,
    operation: (
      flow: LockedMfaFlow,
      transaction: Prisma.TransactionClient,
    ) => Promise<T | MfaAttemptRejected>,
  ): Promise<T> {
    const result = await this.runTransaction(input.schoolId, async (transaction) => {
      const flow = await lockAndValidateFlow(transaction, input);

      if (flow === MFA_ATTEMPT_REJECTED) {
        return flow;
      }

      return operation(flow, transaction);
    });

    if (result === MFA_ATTEMPT_REJECTED) {
      throw new InvalidMfaFlowError();
    }

    return result;
  }
}

export const mfaFlowRepository = new MfaFlowRepository();
