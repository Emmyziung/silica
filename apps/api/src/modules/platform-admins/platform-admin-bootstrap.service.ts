import { createHash, randomBytes } from "node:crypto";

import {
  assertPasswordIsAcceptable,
  hashPassword,
} from "../auth/password/password.service.js";
import {
  platformAdminBootstrapRepository,
  type PlatformAdminBootstrapRepository,
} from "./platform-admin-bootstrap.repository.js";
import { platformAdminEmailSchema } from "./platform-admin-bootstrap.schema.js";

const BOOTSTRAP_TOKEN_LIFETIME_MILLISECONDS = 15 * 60_000;

interface PlatformAdminBootstrapDependencies {
  repository: PlatformAdminBootstrapRepository;
  acceptPassword: (candidate: unknown) => Promise<string>;
  hashAcceptedPassword: (password: string) => Promise<string>;
  generateToken: () => string;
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
  generateToken: () => randomBytes(32).toString("base64url"),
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
    const bootstrapToken = this.dependencies.generateToken();
    const bootstrapTokenDigest = createHash("sha256")
      .update(bootstrapToken, "utf8")
      .digest();
    const createdAt = this.dependencies.now();
    const expiresAt = new Date(
      createdAt.getTime() + BOOTSTRAP_TOKEN_LIFETIME_MILLISECONDS,
    );
    const user = await this.dependencies.repository.createFirst({
      email,
      passwordHash,
      bootstrapTokenDigest,
      createdAt,
      expiresAt,
    });

    return Object.freeze({
      userId: user.userId,
      bootstrapToken,
      expiresAt,
    });
  }
}

export const platformAdminBootstrapService =
  new PlatformAdminBootstrapService();
