import type { Prisma } from "../../../generated/prisma/client.js";
import type {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
} from "../../../generated/prisma/enums.js";
import { managementDatabase } from "../../../infrastructure/database/client.js";
import { secureDigestMatches } from "../../../shared/crypto/opaque-token.js";
import { assertAuthenticationCooldown, AUTHENTICATION_COOLDOWN_MS } from "../rate-limits/authentication-cooldown.js";
import {
  AUTHENTICATION_CHALLENGE_MAX_ATTEMPTS,
  challengePurposeMatchesFlow,
} from "./authentication-challenge.constants.js";

export class AuthenticationFlowUnavailableError extends Error {
  constructor() {
    super("The parent authentication flow is unavailable.");
    this.name = "AuthenticationFlowUnavailableError";
  }
}

export interface ReplaceAuthenticationChallengeInput {
  id: string;
  flowId: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationChallengePurpose;
  secretDigest: Buffer;
  secretKeyVersion: string | null;
  targetDigest: Buffer;
  createdAt: Date;
  expiresAt: Date;
}

export interface ChallengeSecretRecord {
  id: string;
  flowId: string;
  userId: string;
  schoolId: string | null;
  purpose: AuthenticationChallengePurpose;
  secretDigest: Uint8Array;
  secretKeyVersion: string | null;
  targetDigest: Uint8Array;
}

export interface ConsumeAuthenticationChallengeInput {
  id: string;
  flowId: string;
  schoolId: string | null;
  sessionId: string | null;
  flowTokenDigest: Buffer;
  purpose: AuthenticationChallengePurpose;
  targetDigest: Buffer;
  consumedAt: Date;
  verifyOnly?: true;
  verifySecret: (challenge: ChallengeSecretRecord) => boolean;
}

export interface ConsumedAuthenticationChallenge {
  id: string;
  flowId: string;
  userId: string;
  schoolId: string | null;
  purpose: AuthenticationChallengePurpose;
}

export type AuthenticationChallengeConsumptionResult =
  | { status: "CONSUMED" | "VERIFIED"; challenge: ConsumedAuthenticationChallenge }
  | { status: "REJECTED" };

export interface AuthenticationChallengeRepository {
  replace(
    input: ReplaceAuthenticationChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void>;
  consume(
    input: ConsumeAuthenticationChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthenticationChallengeConsumptionResult>;
}

interface LockedFlowRow {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  purpose: AuthenticationFlowPurpose;
  tokenHash: Uint8Array;
  attemptCount: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

interface LockedChallengeRow extends ChallengeSecretRecord {
  attemptCount: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

async function lockFlow(
  transaction: Prisma.TransactionClient,
  flowId: string,
): Promise<LockedFlowRow | undefined> {
  const rows = await transaction.$queryRaw<LockedFlowRow[]>`
    SELECT
      "id",
      "user_id" AS "userId",
      "school_id" AS "schoolId",
      "session_id" AS "sessionId",
      "purpose",
      "token_hash" AS "tokenHash",
      "attempt_count" AS "attemptCount",
      "max_attempts" AS "maxAttempts",
      "expires_at" AS "expiresAt",
      "consumed_at" AS "consumedAt"
    FROM "authentication_flows"
    WHERE "id" = ${flowId}::uuid
    FOR UPDATE
  `;

  return rows[0];
}

export async function replaceAuthenticationChallenge(
  transaction: Prisma.TransactionClient,
  input: ReplaceAuthenticationChallengeInput,
): Promise<void> {
  const flow = await lockFlow(transaction, input.flowId);

  if (
    !flow ||
    flow.userId !== input.userId ||
    flow.schoolId !== input.schoolId ||
    flow.sessionId !== input.sessionId ||
    !challengePurposeMatchesFlow(input.purpose, flow.purpose) ||
    flow.consumedAt ||
    flow.attemptCount >= flow.maxAttempts ||
    flow.expiresAt <= input.createdAt ||
    input.expiresAt > flow.expiresAt
  ) {
    throw new AuthenticationFlowUnavailableError();
  }

  if (input.purpose === "WEBAUTHN_REGISTRATION") {
    const recent = await transaction.authenticationChallenge.findFirst({
      where: {
        flowId: input.flowId, purpose: input.purpose, consumedAt: null,
        createdAt: { gt: new Date(input.createdAt.getTime() - AUTHENTICATION_COOLDOWN_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    assertAuthenticationCooldown(input.createdAt, recent?.createdAt);
  }

  await transaction.$executeRaw`
    UPDATE "authentication_challenges"
       SET "consumed_at" = GREATEST("created_at", ${input.createdAt})
     WHERE "flow_id" = ${input.flowId}::uuid
       AND "purpose" = ${input.purpose}::"authentication_challenge_purpose"
       AND "consumed_at" IS NULL
  `;

  await transaction.authenticationChallenge.create({
    data: {
      id: input.id,
      flowId: input.flowId,
      userId: input.userId,
      schoolId: input.schoolId,
      purpose: input.purpose,
      secretDigest: Uint8Array.from(input.secretDigest),
      secretKeyVersion: input.secretKeyVersion,
      targetDigest: Uint8Array.from(input.targetDigest),
      maxAttempts: AUTHENTICATION_CHALLENGE_MAX_ATTEMPTS,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    },
  });
}

export async function consumeAuthenticationChallenge(
  transaction: Prisma.TransactionClient,
  input: ConsumeAuthenticationChallengeInput,
): Promise<AuthenticationChallengeConsumptionResult> {
  const flow = await lockFlow(transaction, input.flowId);

  if (
    !flow ||
    flow.schoolId !== input.schoolId ||
    flow.sessionId !== input.sessionId ||
    !challengePurposeMatchesFlow(input.purpose, flow.purpose) ||
    flow.consumedAt ||
    flow.expiresAt <= input.consumedAt ||
    flow.attemptCount >= flow.maxAttempts
  ) {
    return { status: "REJECTED" };
  }

  if (!secureDigestMatches(flow.tokenHash, input.flowTokenDigest)) {
    await transaction.authenticationFlow.update({
      where: { id: flow.id },
      data: { attemptCount: { increment: 1 } },
    });

    return { status: "REJECTED" };
  }

  const rows = await transaction.$queryRaw<LockedChallengeRow[]>`
    SELECT
      "id",
      "flow_id" AS "flowId",
      "user_id" AS "userId",
      "school_id" AS "schoolId",
      "purpose",
      "secret_digest" AS "secretDigest",
      "secret_key_version" AS "secretKeyVersion",
      "target_digest" AS "targetDigest",
      "attempt_count" AS "attemptCount",
      "max_attempts" AS "maxAttempts",
      "expires_at" AS "expiresAt",
      "consumed_at" AS "consumedAt"
    FROM "authentication_challenges"
    WHERE "id" = ${input.id}::uuid
      AND "flow_id" = ${input.flowId}::uuid
    FOR UPDATE
  `;
  const challenge = rows[0];

  if (
    !challenge ||
    challenge.consumedAt ||
    challenge.expiresAt <= input.consumedAt ||
    challenge.attemptCount >= challenge.maxAttempts
  ) {
    return { status: "REJECTED" };
  }

  const bindingMatches =
    challenge.purpose === input.purpose &&
    challenge.userId === flow.userId &&
    challenge.schoolId === flow.schoolId &&
    secureDigestMatches(challenge.targetDigest, input.targetDigest);
  const secretMatches = bindingMatches && input.verifySecret(challenge);

  if (!secretMatches) {
    await transaction.authenticationChallenge.update({
      where: { id: challenge.id },
      data: { attemptCount: { increment: 1 } },
    });

    return { status: "REJECTED" };
  }

  if (!input.verifyOnly) {
    await transaction.authenticationChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: input.consumedAt },
    });
  }

  return {
    status: input.verifyOnly ? "VERIFIED" : "CONSUMED",
    challenge: {
      id: challenge.id,
      flowId: challenge.flowId,
      userId: challenge.userId,
      schoolId: challenge.schoolId,
      purpose: challenge.purpose,
    },
  };
}

export class PrismaAuthenticationChallengeRepository
  implements AuthenticationChallengeRepository
{
  async replace(
    input: ReplaceAuthenticationChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    if (transaction) {
      await replaceAuthenticationChallenge(transaction, input);
      return;
    }

    await managementDatabase.$transaction((activeTransaction) =>
      replaceAuthenticationChallenge(activeTransaction, input),
    );
  }

  async consume(
    input: ConsumeAuthenticationChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<AuthenticationChallengeConsumptionResult> {
    if (transaction) {
      return consumeAuthenticationChallenge(transaction, input);
    }

    return managementDatabase.$transaction((activeTransaction) =>
      consumeAuthenticationChallenge(activeTransaction, input),
    );
  }
}

export const authenticationChallengeRepository =
  new PrismaAuthenticationChallengeRepository();
