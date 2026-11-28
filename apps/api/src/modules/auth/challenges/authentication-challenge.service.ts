import { randomUUID } from "node:crypto";

import { z } from "zod";

import { env } from "../../../config/env.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import {
  digestOpaqueToken,
  generateOpaqueToken,
  InvalidOpaqueTokenError,
  parseOpaqueToken,
  secureDigestMatches,
} from "../../../shared/crypto/opaque-token.js";
import { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import {
  AUTHENTICATION_CHALLENGE_LIFETIME_MILLISECONDS,
  EMAIL_OWNERSHIP_CODE_PURPOSES,
  TOKEN_CHALLENGE_PURPOSES,
} from "./authentication-challenge.constants.js";
import {
  digestAuthenticationChallengeTarget,
  digestEmailOwnershipCode,
  digestTokenChallenge,
  generateEmailOwnershipCode,
  parseEmailOwnershipCode,
} from "./authentication-challenge.crypto.js";
import {
  authenticationChallengeRepository,
  type AuthenticationChallengeRepository,
  type ChallengeSecretRecord,
  type ConsumedAuthenticationChallenge,
} from "./authentication-challenge.repository.js";

const challengeIdSchema = z.uuid();

export class InvalidAuthenticationChallengeError extends Error {
  constructor() {
    super("The authentication challenge is invalid or has expired.");
    this.name = "InvalidAuthenticationChallengeError";
  }
}

interface AuthenticationChallengeServiceDependencies {
  repository: AuthenticationChallengeRepository;
  keyRing: VersionedHmacKeyRing;
  generateId: () => string;
  generateToken: () => string;
  generateCode: () => string;
  now: () => Date;
}

interface IssueChallengeInput {
  flowId: string;
  flowExpiresAt: Date;
  userId: string;
  schoolId: string | null;
  sessionId?: string | null;
  purpose: AuthenticationChallengePurpose;
  target: string;
  secret?: unknown;
}

interface ConsumeChallengeInput {
  id: unknown;
  flowId: unknown;
  flowToken: unknown;
  schoolId: string | null;
  sessionId?: string | null;
  secret: unknown;
  purpose: AuthenticationChallengePurpose;
  target: string;
}

export interface IssuedAuthenticationChallenge {
  id: string;
  secret: string;
  expiresAt: Date;
}

const defaultDependencies: AuthenticationChallengeServiceDependencies = {
  repository: authenticationChallengeRepository,
  keyRing: new VersionedHmacKeyRing(env.AUTH_CODE_HMAC_KEYS),
  generateId: randomUUID,
  generateToken: generateOpaqueToken,
  generateCode: generateEmailOwnershipCode,
  now: () => new Date(),
};

export class AuthenticationChallengeService {
  constructor(
    private readonly dependencies: AuthenticationChallengeServiceDependencies =
      defaultDependencies,
  ) {}

  async issueToken(
    input: IssueChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<IssuedAuthenticationChallenge> {
    if (!TOKEN_CHALLENGE_PURPOSES.has(input.purpose)) {
      throw new Error("The challenge purpose does not use an opaque token.");
    }

    const id = this.dependencies.generateId();
    const secret = input.secret === undefined
      ? this.dependencies.generateToken()
      : parseOpaqueToken(input.secret);
    const createdAt = this.dependencies.now();
    const expiresAt = this.calculateExpiry(
      createdAt,
      input.flowExpiresAt,
      input.purpose,
    );
    const targetDigest = digestAuthenticationChallengeTarget(input.target);
    const binding = {
      challengeId: id,
      flowId: input.flowId,
      userId: input.userId,
      schoolId: input.schoolId,
      purpose: input.purpose,
      targetDigest,
    };

    await this.dependencies.repository.replace(
      {
        id,
        flowId: input.flowId,
        userId: input.userId,
        schoolId: input.schoolId,
        sessionId: input.sessionId ?? null,
        purpose: input.purpose,
        secretDigest: digestTokenChallenge(binding, secret),
        secretKeyVersion: null,
        targetDigest,
        createdAt,
        expiresAt,
      },
      transaction,
    );

    return Object.freeze({ id, secret, expiresAt });
  }

  async issueEmailOwnershipCode(
    input: IssueChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<IssuedAuthenticationChallenge> {
    if (!EMAIL_OWNERSHIP_CODE_PURPOSES.has(input.purpose)) {
      throw new Error("The challenge purpose does not use an email code.");
    }

    const id = this.dependencies.generateId();
    const secret = this.dependencies.generateCode();
    const createdAt = this.dependencies.now();
    const expiresAt = this.calculateExpiry(
      createdAt,
      input.flowExpiresAt,
      input.purpose,
    );
    const targetDigest = digestAuthenticationChallengeTarget(input.target);
    const binding = {
      challengeId: id,
      flowId: input.flowId,
      userId: input.userId,
      schoolId: input.schoolId,
      purpose: input.purpose,
      targetDigest,
    };
    const protectedCode = digestEmailOwnershipCode(
      binding,
      secret,
      this.dependencies.keyRing,
    );

    if (!protectedCode) {
      throw new Error("The active email-code HMAC key is unavailable.");
    }

    await this.dependencies.repository.replace(
      {
        id,
        flowId: input.flowId,
        userId: input.userId,
        schoolId: input.schoolId,
        sessionId: input.sessionId ?? null,
        purpose: input.purpose,
        secretDigest: protectedCode.digest,
        secretKeyVersion: protectedCode.keyVersion,
        targetDigest,
        createdAt,
        expiresAt,
      },
      transaction,
    );

    return Object.freeze({ id, secret, expiresAt });
  }

  async consumeToken(
    input: ConsumeChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<ConsumedAuthenticationChallenge> {
    return this.checkToken(input, transaction);
  }

  async verifyRecoveryToken(
    input: Omit<ConsumeChallengeInput, "purpose" | "sessionId">,
    transaction: Prisma.TransactionClient,
  ): Promise<ConsumedAuthenticationChallenge> {
    return this.checkToken({ ...input, purpose: AuthenticationChallengePurpose.PASSWORD_RECOVERY }, transaction, true);
  }

  private async checkToken(
    input: ConsumeChallengeInput,
    transaction?: Prisma.TransactionClient,
    verifyOnly?: true,
  ): Promise<ConsumedAuthenticationChallenge> {
    return this.consume(
      input,
      TOKEN_CHALLENGE_PURPOSES,
      (candidate) => parseOpaqueToken(candidate),
      (challenge, secret) =>
        secureDigestMatches(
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
            secret,
          ),
        ),
      transaction,
      verifyOnly,
    );
  }

  async consumeEmailOwnershipCode(
    input: ConsumeChallengeInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<ConsumedAuthenticationChallenge> {
    return this.consume(
      input,
      EMAIL_OWNERSHIP_CODE_PURPOSES,
      parseEmailOwnershipCode,
      (challenge, secret) => {
        if (!challenge.secretKeyVersion) {
          return false;
        }

        const protectedCode = digestEmailOwnershipCode(
          {
            challengeId: challenge.id,
            flowId: challenge.flowId,
            userId: challenge.userId,
            schoolId: challenge.schoolId,
            purpose: challenge.purpose,
            targetDigest: challenge.targetDigest,
          },
          secret,
          this.dependencies.keyRing,
          challenge.secretKeyVersion,
        );

        return (
          protectedCode !== null &&
          secureDigestMatches(challenge.secretDigest, protectedCode.digest)
        );
      },
      transaction,
    );
  }

  private async consume(
    input: ConsumeChallengeInput,
    allowedPurposes: ReadonlySet<AuthenticationChallengePurpose>,
    parseSecret: (candidate: unknown) => string,
    verifySecret: (challenge: ChallengeSecretRecord, secret: string) => boolean,
    transaction?: Prisma.TransactionClient,
    verifyOnly?: true,
  ): Promise<ConsumedAuthenticationChallenge> {
    try {
      if (!allowedPurposes.has(input.purpose)) {
        throw new InvalidAuthenticationChallengeError();
      }

      const id = challengeIdSchema.parse(input.id);
      const flowId = challengeIdSchema.parse(input.flowId);
      const flowToken = parseOpaqueToken(input.flowToken);
      const secret = parseSecret(input.secret);
      const result = await this.dependencies.repository.consume(
        {
          id,
          flowId,
          schoolId: input.schoolId,
          sessionId: input.sessionId ?? null,
          flowTokenDigest: digestOpaqueToken(flowToken),
          purpose: input.purpose,
          targetDigest: digestAuthenticationChallengeTarget(input.target),
          consumedAt: this.dependencies.now(),
          ...(verifyOnly ? { verifyOnly } : {}),
          verifySecret: (challenge) => verifySecret(challenge, secret),
        },
        transaction,
      );

      if (result.status === (verifyOnly ? "VERIFIED" : "CONSUMED")) {
        return Object.freeze(result.challenge);
      }
    } catch (error: unknown) {
      if (
        !(
          error instanceof InvalidAuthenticationChallengeError ||
          error instanceof InvalidOpaqueTokenError ||
          error instanceof z.ZodError ||
          (error instanceof Error &&
            error.message === "The email ownership code is malformed.")
        )
      ) {
        throw error;
      }
    }

    throw new InvalidAuthenticationChallengeError();
  }

  private calculateExpiry(
    createdAt: Date,
    flowExpiresAt: Date,
    purpose: AuthenticationChallengePurpose,
  ): Date {
    const challengeExpiresAt = new Date(
      createdAt.getTime() +
        AUTHENTICATION_CHALLENGE_LIFETIME_MILLISECONDS[purpose],
    );

    return challengeExpiresAt < flowExpiresAt
      ? challengeExpiresAt
      : new Date(flowExpiresAt);
  }
}

export const authenticationChallengeService =
  new AuthenticationChallengeService();
