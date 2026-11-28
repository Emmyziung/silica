import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import {
  digestOpaqueToken,
  generateOpaqueToken,
  InvalidOpaqueTokenError,
  parseOpaqueToken,
} from "../../../shared/crypto/opaque-token.js";
import { AUTHENTICATION_FLOW_LIFETIME_MILLISECONDS } from "./authentication-flow.constants.js";
import {
  authenticationFlowRepository,
  type AuthenticationFlowRepository,
  type ConsumedAuthenticationFlow,
} from "./authentication-flow.repository.js";

const flowIdSchema = z.uuid();
const PASSWORD_PROTECTED_FLOW_PURPOSES = new Set<AuthenticationFlowPurpose>([
  "LOGIN",
  "STEP_UP",
  "MFA_ENROLLMENT",
  "PLATFORM_BOOTSTRAP",
]);
const SESSION_OPTIONAL_FLOW_PURPOSES = new Set<AuthenticationFlowPurpose>([
  "STEP_UP",
  "MFA_ENROLLMENT",
]);

export class InvalidAuthenticationFlowError extends Error {
  constructor() {
    super("The authentication flow is invalid or has expired.");
    this.name = "InvalidAuthenticationFlowError";
  }
}

interface AuthenticationFlowServiceDependencies {
  repository: AuthenticationFlowRepository;
  generateId: () => string;
  generateToken: () => string;
  now: () => Date;
}

export interface IssuedAuthenticationFlow {
  id: string;
  token: string;
  expiresAt: Date;
}

const defaultDependencies: AuthenticationFlowServiceDependencies = {
  repository: authenticationFlowRepository,
  generateId: randomUUID,
  generateToken: generateOpaqueToken,
  now: () => new Date(),
};

export class AuthenticationFlowService {
  constructor(
    private readonly dependencies: AuthenticationFlowServiceDependencies =
      defaultDependencies,
  ) {}

  async issue(
    input: {
      userId: string;
      schoolId: string | null;
      sessionId?: string | null;
      purpose: AuthenticationFlowPurpose;
      passwordAuthenticatedAt?: Date;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<IssuedAuthenticationFlow> {
    const id = this.dependencies.generateId();
    const token = this.dependencies.generateToken();
    const createdAt = this.dependencies.now();
    const requiresPasswordProof = PASSWORD_PROTECTED_FLOW_PURPOSES.has(
      input.purpose,
    );
    const sessionId = input.sessionId ?? null;
    const sessionBindingIsValid =
      (input.purpose === "STEP_UP" && sessionId !== null) ||
      input.purpose === "MFA_ENROLLMENT" ||
      (!SESSION_OPTIONAL_FLOW_PURPOSES.has(input.purpose) && sessionId === null);

    if (
      (requiresPasswordProof && !input.passwordAuthenticatedAt) ||
      (!requiresPasswordProof && input.passwordAuthenticatedAt) ||
      !sessionBindingIsValid
    ) {
      throw new Error(
        "The authentication flow received invalid password-proof state.",
      );
    }

    const expiresAt = new Date(
      createdAt.getTime() +
        AUTHENTICATION_FLOW_LIFETIME_MILLISECONDS[input.purpose],
    );

    await this.dependencies.repository.replace(
      {
        id,
        userId: input.userId,
        schoolId: input.schoolId,
        sessionId,
        purpose: input.purpose,
        passwordAuthenticatedAt: input.passwordAuthenticatedAt ?? null,
        tokenDigest: digestOpaqueToken(token),
        createdAt,
        expiresAt,
      },
      transaction,
    );

    return Object.freeze({ id, token, expiresAt });
  }

  async consume(
    input: {
      id: unknown;
      token: unknown;
      schoolId: string | null;
      sessionId?: string | null;
      purpose: AuthenticationFlowPurpose;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<ConsumedAuthenticationFlow> {
    try {
      const id = flowIdSchema.parse(input.id);
      const token = parseOpaqueToken(input.token);
      const result = await this.dependencies.repository.consume(
        {
          id,
          schoolId: input.schoolId,
          sessionId: input.sessionId ?? null,
          purpose: input.purpose,
          tokenDigest: digestOpaqueToken(token),
          consumedAt: this.dependencies.now(),
        },
        transaction,
      );

      if (result.status === "CONSUMED") {
        return Object.freeze(result.flow);
      }
    } catch (error: unknown) {
      if (!(error instanceof InvalidOpaqueTokenError || error instanceof z.ZodError)) {
        throw error;
      }
    }

    throw new InvalidAuthenticationFlowError();
  }
}

export const authenticationFlowService = new AuthenticationFlowService();
