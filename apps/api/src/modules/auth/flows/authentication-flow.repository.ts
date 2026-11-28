import { secureDigestMatches } from "../../../shared/crypto/opaque-token.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { assertAuthenticationCooldown, AUTHENTICATION_COOLDOWN_MS } from "../rate-limits/authentication-cooldown.js";
import { AUTHENTICATION_FLOW_MAX_ATTEMPTS } from "./authentication-flow.constants.js";

const COOLED_FLOW_PURPOSES = new Set<AuthenticationFlowPurpose>([
  "MFA_ENROLLMENT", "EMAIL_CHANGE", "SCHOOL_REGISTRATION", "ACCOUNT_ACTIVATION",
]);

export class AuthenticationFlowSubjectUnavailableError extends Error {
  constructor() {
    super("The authentication flow subject is unavailable.");
    this.name = "AuthenticationFlowSubjectUnavailableError";
  }
}

export interface ReplaceAuthenticationFlowInput {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  passwordAuthenticatedAt: Date | null;
  tokenDigest: Buffer;
  createdAt: Date;
  expiresAt: Date;
}

export interface ConsumeAuthenticationFlowInput {
  id: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  tokenDigest: Buffer;
  consumedAt: Date;
}

export interface ConsumedAuthenticationFlow {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  passwordAuthenticatedAt: Date | null;
}

export type AuthenticationFlowConsumptionResult =
  | { status: "CONSUMED"; flow: ConsumedAuthenticationFlow }
  | { status: "REJECTED" };

export interface AuthenticationFlowRepository {
  replace(
    input: ReplaceAuthenticationFlowInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
  consume(
    input: ConsumeAuthenticationFlowInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthenticationFlowConsumptionResult>;
}

interface LockedAuthenticationFlowRow {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  passwordAuthenticatedAt: Date | null;
  tokenHash: Uint8Array;
  attemptCount: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export async function replaceAuthenticationFlow(
  transaction: Prisma.TransactionClient,
  input: ReplaceAuthenticationFlowInput,
): Promise<void> {
  const subjects = await transaction.$queryRaw<
    { id: string; schoolId: string | null }[]
  >`
    SELECT "id", "school_id" AS "schoolId"
      FROM "users"
     WHERE "id" = ${input.userId}::uuid
     FOR UPDATE
  `;
  const subject = subjects[0];

  if (!subject || subject.schoolId !== input.schoolId) {
    throw new AuthenticationFlowSubjectUnavailableError();
  }

  if (COOLED_FLOW_PURPOSES.has(input.purpose)) {
    const recent = await transaction.authenticationFlow.findFirst({
      where: {
        userId: input.userId, schoolId: input.schoolId, purpose: input.purpose, consumedAt: null,
        createdAt: { gt: new Date(input.createdAt.getTime() - AUTHENTICATION_COOLDOWN_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    assertAuthenticationCooldown(input.createdAt, recent?.createdAt);
  }

  await transaction.$executeRaw`
    UPDATE "authentication_challenges" AS challenge
       SET "consumed_at" = GREATEST(challenge."created_at", ${input.createdAt})
      FROM "authentication_flows" AS flow
     WHERE challenge."flow_id" = flow."id"
       AND flow."user_id" = ${input.userId}::uuid
       AND flow."school_id" IS NOT DISTINCT FROM ${input.schoolId}::uuid
       AND flow."purpose" = ${input.purpose}::"authentication_flow_purpose"
       AND flow."consumed_at" IS NULL
       AND challenge."consumed_at" IS NULL
  `;

  await transaction.$executeRaw`
    UPDATE "authentication_flows"
       SET "consumed_at" = GREATEST("created_at", ${input.createdAt})
     WHERE "user_id" = ${input.userId}::uuid
       AND "school_id" IS NOT DISTINCT FROM ${input.schoolId}::uuid
       AND "purpose" = ${input.purpose}::"authentication_flow_purpose"
       AND "consumed_at" IS NULL
  `;

  await transaction.authenticationFlow.create({
    data: {
      id: input.id,
      userId: input.userId,
      schoolId: input.schoolId,
      sessionId: input.sessionId,
      purpose: input.purpose,
      passwordAuthenticatedAt: input.passwordAuthenticatedAt,
      tokenHash: Uint8Array.from(input.tokenDigest),
      maxAttempts: AUTHENTICATION_FLOW_MAX_ATTEMPTS,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    },
  });
}

export async function consumeAuthenticationFlow(
  transaction: Prisma.TransactionClient,
  input: ConsumeAuthenticationFlowInput,
): Promise<AuthenticationFlowConsumptionResult> {
  const rows = await transaction.$queryRaw<LockedAuthenticationFlowRow[]>`
    SELECT
      "id",
      "user_id" AS "userId",
      "school_id" AS "schoolId",
      "session_id" AS "sessionId",
      "purpose",
      "password_authenticated_at" AS "passwordAuthenticatedAt",
      "token_hash" AS "tokenHash",
      "attempt_count" AS "attemptCount",
      "max_attempts" AS "maxAttempts",
      "expires_at" AS "expiresAt",
      "consumed_at" AS "consumedAt"
    FROM "authentication_flows"
    WHERE "id" = ${input.id}::uuid
    FOR UPDATE
  `;
  const flow = rows[0];

  if (
    !flow ||
    flow.schoolId !== input.schoolId ||
    flow.sessionId !== input.sessionId ||
    flow.purpose !== input.purpose ||
    flow.consumedAt ||
    flow.expiresAt <= input.consumedAt ||
    flow.attemptCount >= flow.maxAttempts
  ) {
    return { status: "REJECTED" };
  }

  if (!secureDigestMatches(flow.tokenHash, input.tokenDigest)) {
    await transaction.authenticationFlow.update({
      where: { id: flow.id },
      data: { attemptCount: { increment: 1 } },
    });

    return { status: "REJECTED" };
  }

  await transaction.authenticationChallenge.updateMany({
    where: { flowId: flow.id, consumedAt: null },
    data: { consumedAt: input.consumedAt },
  });
  await transaction.authenticationFlow.update({
    where: { id: flow.id },
    data: { consumedAt: input.consumedAt },
  });

  return {
    status: "CONSUMED",
    flow: {
      id: flow.id,
      userId: flow.userId,
      schoolId: flow.schoolId,
      sessionId: flow.sessionId,
      purpose: flow.purpose,
      passwordAuthenticatedAt: flow.passwordAuthenticatedAt,
    },
  };
}

export class PrismaAuthenticationFlowRepository
  implements AuthenticationFlowRepository
{
  async replace(
    input: ReplaceAuthenticationFlowInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    if (transaction) {
      await replaceAuthenticationFlow(transaction, input);
      return;
    }

    await managementDatabase.$transaction((activeTransaction) =>
      replaceAuthenticationFlow(activeTransaction, input),
    );
  }

  async consume(
    input: ConsumeAuthenticationFlowInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthenticationFlowConsumptionResult> {
    if (transaction) {
      return consumeAuthenticationFlow(transaction, input);
    }

    return managementDatabase.$transaction((activeTransaction) =>
      consumeAuthenticationFlow(activeTransaction, input),
    );
  }
}

export const authenticationFlowRepository =
  new PrismaAuthenticationFlowRepository();
