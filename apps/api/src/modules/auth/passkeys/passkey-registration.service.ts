import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type PublicKeyCredentialCreationOptionsJSON,
  type RegistrationResponseJSON,
  type VerifiedRegistrationResponse,
} from "@simplewebauthn/server";

import { env } from "../../../config/env.js";
import {
  AuthenticationChallengePurpose,
  UserRole,
} from "../../../generated/prisma/enums.js";
import { InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import {
  completeMfaFlow,
  type MfaCompletionResult,
} from "../mfa/mfa-completion.js";
import { rejectLockedMfaFlow } from "../mfa/mfa-flow.repository.js";
import { FactorOperationDeniedError } from "../mfa/mfa.errors.js";
import { MAXIMUM_PASSKEYS_PER_USER } from "../mfa/mfa.constants.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { passkeyChallengeTarget } from "./passkey.challenge.js";
import { listPasskeys, storePasskey } from "./passkey.repository.js";
import {
  passkeyRegistrationOptionsSchema,
  passkeyRegistrationVerificationSchema,
} from "./passkey.schema.js";
import {
  decodePasskeyChallenge,
  defaultPasskeyDependencies,
  isUniqueConstraintError,
  PASSKEY_REGISTRATION_PURPOSES,
  PASSKEY_TIMEOUT_MILLISECONDS,
  relyingPartyId,
  type PasskeyServiceDependencies,
} from "./passkey.service.shared.js";

async function verifyRegistration(
  response: RegistrationResponseJSON,
  challenge: string,
  origin: string,
  rpId: string,
): Promise<VerifiedRegistrationResponse | null> {
  try {
    return await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      expectedType: "webauthn.create",
      requireUserPresence: true,
      requireUserVerification: true,
    });
  } catch {
    return null;
  }
}

export class PasskeyRegistrationService {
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
    options: PublicKeyCredentialCreationOptionsJSON;
  }> {
    const request = passkeyRegistrationOptionsSchema.parse(input);
    const at = this.dependencies.now();
    const rpId = relyingPartyId(schoolId);

    return this.dependencies.flowRepository.withLocked(
      {
        proof: request.flow,
        schoolId,
        sessionId: currentContext?.sessionId ?? null,
        allowedPurposes: PASSKEY_REGISTRATION_PURPOSES,
        at,
      },
      async (flow, transaction) => {
        if (
          (flow.userRole !== UserRole.PLATFORM_ADMIN &&
            flow.userRole !== UserRole.SCHOOL_ADMIN) ||
          flow.passkeyCount >= MAXIMUM_PASSKEYS_PER_USER
        ) {
          throw new FactorOperationDeniedError();
        }

        const passkeys = await listPasskeys(transaction, flow);
        const options = await generateRegistrationOptions({
          rpName: env.WEBAUTHN_RP_NAME,
          rpID: rpId,
          userName: flow.email,
          userDisplayName: flow.email,
          userID: Uint8Array.from(Buffer.from(flow.userId, "utf8")),
          timeout: PASSKEY_TIMEOUT_MILLISECONDS,
          attestationType: "none",
          excludeCredentials: passkeys.map((passkey) => ({
            id: Buffer.from(passkey.credentialId).toString("base64url"),
            transports: passkey.transports,
          })),
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "required",
          },
        });
        const issued = await this.dependencies.challengeService.issueToken(
          {
            flowId: flow.id,
            flowExpiresAt: flow.expiresAt,
            userId: flow.userId,
            schoolId: flow.schoolId,
            sessionId: flow.sessionId,
            purpose: AuthenticationChallengePurpose.WEBAUTHN_REGISTRATION,
            target: passkeyChallengeTarget({
              ceremony: "REGISTRATION",
              origin,
              rpId,
              userId: flow.userId,
              name: request.name,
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
    const request = passkeyRegistrationVerificationSchema.parse(input);
    const verifiedAt = this.dependencies.now();
    const rpId = relyingPartyId(schoolId);

    try {
      return await this.dependencies.flowRepository.withLocked(
        {
          proof: request.flow,
          schoolId,
          sessionId: currentContext?.sessionId ?? null,
          allowedPurposes: PASSKEY_REGISTRATION_PURPOSES,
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

          const verification = await verifyRegistration(
            request.response as RegistrationResponseJSON,
            challenge,
            origin,
            rpId,
          );
          if (!verification?.verified || !verification.registrationInfo) {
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
                purpose: AuthenticationChallengePurpose.WEBAUTHN_REGISTRATION,
                target: passkeyChallengeTarget({
                  ceremony: "REGISTRATION",
                  origin,
                  rpId,
                  userId: flow.userId,
                  name: request.name,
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

          const info = verification.registrationInfo;
          const passkeyCountAfter = await storePasskey(transaction, {
            flow,
            name: request.name,
            credentialId: Buffer.from(info.credential.id, "base64url"),
            publicKey: info.credential.publicKey,
            counter: info.credential.counter,
            transports: request.response.response.transports ?? [],
            deviceType: info.credentialDeviceType,
            backedUp: info.credentialBackedUp,
            aaguid: info.aaguid,
            createdAt: verifiedAt,
          });

          return completeMfaFlow(transaction, {
            flow,
            completedAt: verifiedAt,
            method: "PASSKEY",
            currentContext,
            factorChanged: true,
            passkeyCountAfter,
          });
        },
      );
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new FactorOperationDeniedError();
      }
      throw error;
    }
  }
}
