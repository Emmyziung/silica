import { randomUUID } from "node:crypto";

import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
} from "../../generated/prisma/enums.js";
import {
  digestAuthenticationChallengeTarget,
  digestTokenChallenge,
} from "../auth/challenges/authentication-challenge.crypto.js";
import {
  assertPasswordIsAcceptable,
  hashPassword,
} from "../auth/password/password.service.js";
import { AUTHENTICATION_FLOW_LIFETIME_MILLISECONDS } from "../auth/flows/authentication-flow.constants.js";
import {
  digestOpaqueToken,
  generateOpaqueToken,
} from "../../shared/crypto/opaque-token.js";
import {
  platformAdminBootstrapRepository,
  type PlatformAdminBootstrapRepository,
} from "./platform-admin-bootstrap.repository.js";
import { platformAdminEmailSchema } from "./platform-admin-bootstrap.schema.js";

interface PlatformAdminBootstrapDependencies {
  repository: PlatformAdminBootstrapRepository;
  acceptPassword: (candidate: unknown) => Promise<string>;
  hashAcceptedPassword: (password: string) => Promise<string>;
  generateUserId: () => string;
  generateFlowId: () => string;
  generateChallengeId: () => string;
  generateFlowToken: () => string;
  generateChallengeToken: () => string;
  now: () => Date;
}

export interface PlatformAdminBootstrapResult {
  userId: string;
  bootstrapToken: string;
  expiresAt: Date;
}

const defaultDependencies: PlatformAdminBootstrapDependencies = {
  repository: platformAdminBootstrapRepository,
  acceptPassword: assertPasswordIsAcceptable,
  hashAcceptedPassword: hashPassword,
  generateUserId: randomUUID,
  generateFlowId: randomUUID,
  generateChallengeId: randomUUID,
  generateFlowToken: generateOpaqueToken,
  generateChallengeToken: generateOpaqueToken,
  now: () => new Date(),
};

export class PlatformAdminBootstrapService {
  constructor(
    private readonly dependencies: PlatformAdminBootstrapDependencies =
      defaultDependencies,
  ) {}

  async createFirst(input: {
    email: unknown;
    password: unknown;
  }): Promise<PlatformAdminBootstrapResult> {
    const email = platformAdminEmailSchema.parse(input.email);
    const password = await this.dependencies.acceptPassword(input.password);
    const passwordHash = await this.dependencies.hashAcceptedPassword(password);
    const userId = this.dependencies.generateUserId();
    const flowId = this.dependencies.generateFlowId();
    const challengeId = this.dependencies.generateChallengeId();
    const flowToken = this.dependencies.generateFlowToken();
    const challengeToken = this.dependencies.generateChallengeToken();
    const challengeTargetDigest =
      digestAuthenticationChallengeTarget(email);
    const challengeSecretDigest = digestTokenChallenge(
      {
        challengeId,
        flowId,
        userId,
        schoolId: null,
        purpose: AuthenticationChallengePurpose.PLATFORM_BOOTSTRAP,
        targetDigest: challengeTargetDigest,
      },
      challengeToken,
    );
    const createdAt = this.dependencies.now();
    const expiresAt = new Date(
      createdAt.getTime() +
        AUTHENTICATION_FLOW_LIFETIME_MILLISECONDS[
          AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP
        ],
    );
    const user = await this.dependencies.repository.createFirst({
      userId,
      email,
      passwordHash,
      flowId,
      flowTokenDigest: digestOpaqueToken(flowToken),
      challengeId,
      challengeSecretDigest,
      challengeTargetDigest,
      createdAt,
      expiresAt,
    });

    return Object.freeze({
      userId: user.userId,
      bootstrapToken: [
        flowId,
        flowToken,
        challengeId,
        challengeToken,
      ].join("."),
      expiresAt,
    });
  }
}

export const platformAdminBootstrapService =
  new PlatformAdminBootstrapService();
