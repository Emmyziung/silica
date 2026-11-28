import type { VersionedHmacKeyRing } from "../../../shared/crypto/versioned-hmac.js";
import { canonicalIpAddress } from "../../../shared/http/ip-address.js";
import { digestRequestIdentity, rateLimitKeyRing } from "./rate-limit-key.js";
import { authRatePolicies, type RateLimitPolicy } from "./rate-limit.policies.js";
import { rateLimitRepository, type RateLimitDecision, type RateLimitRepository } from "./rate-limit.repository.js";

export type RateLimitedOperation = "LOGIN" | "RECOVERY_REQUEST" | "RECOVERY_PROOF" | "REGISTRATION";

interface AuthRateLimitInput {
  operation: RateLimitedOperation;
  address: string | undefined;
  account?: { schoolId: string | null; identifier: string };
}

const ipPolicies: Record<RateLimitedOperation, readonly RateLimitPolicy[]> = {
  LOGIN: [authRatePolicies.loginIp],
  RECOVERY_REQUEST: [authRatePolicies.recoveryIp],
  RECOVERY_PROOF: [authRatePolicies.recoveryIp],
  REGISTRATION: [authRatePolicies.registrationHour, authRatePolicies.registrationDay],
};

const accountPolicies = {
  LOGIN: authRatePolicies.loginAccount,
  RECOVERY_REQUEST: authRatePolicies.recoveryAccount,
};

interface RateLimitDependencies {
  repository: Pick<RateLimitRepository, "charge">;
  keyRing: VersionedHmacKeyRing;
  now: () => Date;
}

export class RateLimitService {
  constructor(private readonly dependencies: RateLimitDependencies = {
    repository: rateLimitRepository,
    keyRing: rateLimitKeyRing,
    now: () => new Date(),
  }) {}

  async check(input: AuthRateLimitInput): Promise<RateLimitDecision> {
    const address = canonicalIpAddress(input.address) ?? "unknown";
    const ipDigest = digestRequestIdentity(this.dependencies.keyRing, "audit.ip", null, address);
    const checkedAt = this.dependencies.now();
    const ipDecision = await this.charge(ipPolicies[input.operation], null, address, ipDigest, checkedAt);
    if ("retryAfterSeconds" in ipDecision || !input.account) return ipDecision;

    if (input.operation === "LOGIN" || input.operation === "RECOVERY_REQUEST") {
      return this.charge([accountPolicies[input.operation]], input.account.schoolId, input.account.identifier, ipDigest, checkedAt);
    }
    return ipDecision;
  }

  private charge(policies: readonly RateLimitPolicy[], schoolId: string | null, identifier: string, ipDigest: Buffer, observedAt: Date) {
    return this.dependencies.repository.charge({
      schoolId, ipDigest, observedAt,
      buckets: policies.map((policy) => {
        const start = Math.floor(observedAt.getTime() / policy.windowMs) * policy.windowMs;
        return {
          policy, keyDigest: digestRequestIdentity(this.dependencies.keyRing, policy.name, schoolId, identifier),
          windowStart: new Date(start), windowEnd: new Date(start + policy.windowMs),
        };
      }),
    });
  }
}

export const rateLimitService = new RateLimitService();
