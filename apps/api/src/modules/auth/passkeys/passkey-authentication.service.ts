import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type VerifiedAuthenticationResponse,
} from "@simplewebauthn/server";

import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import { InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import {
  completeMfaFlow,
  type MfaCompletionResult,
} from "../mfa/mfa-completion.js";
import { rejectLockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { passkeyChallengeTarget } from "./passkey.challenge.js";
import {
  listPasskeys,
  lockPasskeyByCredentialId,
  recordPasskeyUse,
  type StoredPasskey,
} from "./passkey.repository.js";
import {
  passkeyAuthenticationOptionsSchema,
  passkeyAuthenticationVerificationSchema,
} from "./passkey.schema.js";
import {
  decodePasskeyChallenge,
  defaultPasskeyDependencies,
  PASSKEY_AUTHENTICATION_PURPOSES,
  PASSKEY_TIMEOUT_MILLISECONDS,
  relyingPartyId,
  type PasskeyServiceDependencies,
} from "./passkey.service.shared.js";

async function verifyAuthentication(
  response: AuthenticationResponseJSON,
  passkey: StoredPasskey,
  challenge: string,
  origin: string,
  rpId: string,
): Promise<VerifiedAuthenticationResponse | null> {
  try {
    return await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      expectedType: "webauthn.get",
      requireUserVerification: true,
      credential: {
        id: Buffer.from(passkey.credentialId).toString("base64url"),
        publicKey: Uint8Array.from(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: passkey.transports,
      },
    });
  } catch {
    return null;
  }
}

export class PasskeyAuthenticationService {
  constructor(
    private readonly dependencies: PasskeyServiceDependencies =
      defaultPasskeyDependencies,
  ) {}

  async options(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<{
    challengeId: string;
    options: PublicKeyCredentialRequestOptionsJSON;
  }> {
    const request = passkeyAuthenticationOptionsSchema.parse(input);
    const at = this.dependencies.now();
    const rpId = relyingPartyId();

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes: PASSKEY_AUTHENTICATION_PURPOSES,
        at,
      },
      async (flow, transaction) => {
        const passkeys = await listPasskeys(transaction, flow);
        if (passkeys.length === 0) {
          throw new FactorOperationDeniedError();
        }

        const options = await generateAuthenticationOptions({
          rpID: rpId,
          timeout: PASSKEY_TIMEOUT_MILLISECONDS,
          userVerification: "required",
          allowCredentials: passkeys.map((passkey) => ({
            id: Buffer.from(passkey.credentialId).toString("base64url"),
            transports: passkey.transports,
          })),
        });
        const issued = await this.dependencies.challengeService.issueToken(
          {
            flowId: flow.id,
            flowExpiresAt: flow.expiresAt,
            userId: flow.userId,
            schoolId: flow.schoolId,
            sessionId: flow.sessionId,
            purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
            target: passkeyChallengeTarget({
              ceremony: "AUTHENTICATION",
              origin,
              rpId,
              userId: flow.userId,
            }),
            secret: options.challenge,
          },
          transaction,
        );

        return Object.freeze({ challengeId: issued.id, options });
      },
    );
  }

  async verify(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<MfaCompletionResult> {
    const request = passkeyAuthenticationVerificationSchema.parse(input);
    const verifiedAt = this.dependencies.now();
    const rpId = relyingPartyId();

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes: PASSKEY_AUTHENTICATION_PURPOSES,
        at: verifiedAt,
      },
      async (flow, transaction) => {
        let challenge: string;
        try {
          challenge = decodePasskeyChallenge(
            request.response.response.clientDataJSON,
          );
        } catch {
          return rejectLockedMfaFlow(
            transaction,
            flow,
            verifiedAt,
            "PASSKEY",
          );
        }

        const credentialId = Buffer.from(request.response.id, "base64url");
        const passkey = await lockPasskeyByCredentialId(
          transaction,
          flow,
          credentialId,
        );
        if (!passkey || passkey.counter > BigInt(Number.MAX_SAFE_INTEGER)) {
          return rejectLockedMfaFlow(
            transaction,
            flow,
            verifiedAt,
            "PASSKEY",
          );
        }

        const verification = await verifyAuthentication(
          request.response as AuthenticationResponseJSON,
          passkey,
          challenge,
          origin,
          rpId,
        );
        if (!verification?.verified) {
          return rejectLockedMfaFlow(
            transaction,
            flow,
            verifiedAt,
            "PASSKEY",
          );
        }

        try {
          await this.dependencies.challengeService.consumeToken(
            {
              id: request.challengeId,
              flowId: flow.id,
              flowToken: request.flow.token,
              schoolId: flow.schoolId,
              sessionId: flow.sessionId,
              secret: challenge,
              purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
              target: passkeyChallengeTarget({
                ceremony: "AUTHENTICATION",
                origin,
                rpId,
                userId: flow.userId,
              }),
            },
            transaction,
          );
        } catch (error: unknown) {
          if (error instanceof InvalidAuthenticationChallengeError) {
            return rejectLockedMfaFlow(
              transaction,
              flow,
              verifiedAt,
              "PASSKEY",
            );
          }
          throw error;
        }

        const recorded = await recordPasskeyUse(transaction, passkey, {
          newCounter: verification.authenticationInfo.newCounter,
          deviceType: verification.authenticationInfo.credentialDeviceType,
          backedUp: verification.authenticationInfo.credentialBackedUp,
          usedAt: verifiedAt,
        });
        if (!recorded) {
          return rejectLockedMfaFlow(
            transaction,
            flow,
            verifiedAt,
            "PASSKEY",
          );
        }

        return completeMfaFlow(transaction, {
          flow,
          completedAt: verifiedAt,
          method: "PASSKEY",
          currentContext,
          factorChanged: false,
        });
      },
    );
  }
}
