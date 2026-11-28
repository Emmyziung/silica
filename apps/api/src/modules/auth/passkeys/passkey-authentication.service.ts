import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";

import { completeMfaFlow, type MfaCompletionResult } from "../mfa/mfa-completion.js";
import { rejectLockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { issuePasskeyAssertionOptions, verifyPasskeyAssertion } from "./passkey-authentication.proof.js";
import {
  passkeyAuthenticationOptionsSchema,
  passkeyAuthenticationVerificationSchema,
} from "./passkey.schema.js";
import {
  defaultPasskeyDependencies,
  PASSKEY_AUTHENTICATION_PURPOSES,
  type PasskeyServiceDependencies,
} from "./passkey.service.shared.js";

export class PasskeyAuthenticationService {
  constructor(
    private readonly dependencies: PasskeyServiceDependencies = defaultPasskeyDependencies,
  ) {}

  async options(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
    const request = passkeyAuthenticationOptionsSchema.parse(input);
    return this.dependencies.flowRepository.withLocked({
      proof: request.flow,
      schoolId,
      sessionId: currentContext?.sessionId ?? null,
      allowedPurposes: PASSKEY_AUTHENTICATION_PURPOSES,
      at: this.dependencies.now(),
    }, async (flow, transaction) => {
      const issued = await issuePasskeyAssertionOptions(
        transaction, this.dependencies.challengeService, flow, origin,
      );
      if (!issued) {
        throw new FactorOperationDeniedError();
      }
      return issued;
    });
  }

  async verify(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<MfaCompletionResult> {
    const request = passkeyAuthenticationVerificationSchema.parse(input);
    const verifiedAt = this.dependencies.now();
    return this.dependencies.flowRepository.withLocked({
      proof: request.flow,
      schoolId,
      sessionId: currentContext?.sessionId ?? null,
      allowedPurposes: PASSKEY_AUTHENTICATION_PURPOSES,
      at: verifiedAt,
    }, async (flow, transaction) => {
      const verified = await verifyPasskeyAssertion(
        transaction, this.dependencies.challengeService, flow,
        { challengeId: request.challengeId, flowToken: request.flow.token, response: request.response },
        origin, verifiedAt,
      );
      if (!verified) {
        return rejectLockedMfaFlow(transaction, flow, verifiedAt, "PASSKEY");
      }
      return completeMfaFlow(transaction, {
        flow, completedAt: verifiedAt, method: "PASSKEY", currentContext, factorChanged: false,
      });
    });
  }
}
