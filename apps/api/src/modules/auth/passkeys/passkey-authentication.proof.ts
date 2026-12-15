import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";

import type { Prisma } from "../../../generated/prisma/client.js";
import { AuthenticationChallengePurpose } from "../../../generated/prisma/enums.js";
import { InvalidAuthenticationChallengeError } from "../challenges/authentication-challenge.service.js";
import { passkeyChallengeTarget } from "./passkey.challenge.js";
import { listPasskeys, lockPasskeyByCredentialId, recordPasskeyUse } from "./passkey.repository.js";
import type { ParsedAuthenticationResponse } from "./passkey.schema.js";
import { decodePasskeyChallenge, PASSKEY_TIMEOUT_MILLISECONDS, relyingPartyId, type PasskeyServiceDependencies } from "./passkey.service.shared.js";

interface PasskeySubject {
  id: string;
  userId: string;
  schoolId: string | null;
  sessionId: string | null;
  expiresAt: Date;
}

function expectedChallengeTarget(subject: PasskeySubject, origin: string, rpId: string) {
  return passkeyChallengeTarget({ ceremony: "AUTHENTICATION", origin, rpId, userId: subject.userId });
}

export async function issuePasskeyAssertionOptions(
  transaction: Prisma.TransactionClient,
  challenges: Pick<PasskeyServiceDependencies["challengeService"], "issueToken">,
  subject: PasskeySubject,
  origin: string,
) {
  const passkeys = await listPasskeys(transaction, subject);
  if (passkeys.length === 0) return null;

  const rpId = relyingPartyId(subject.schoolId);
  const options = await generateAuthenticationOptions({
    rpID: rpId,
    timeout: PASSKEY_TIMEOUT_MILLISECONDS,
    userVerification: "required",
    allowCredentials: passkeys.map((passkey) => ({
      id: Buffer.from(passkey.credentialId).toString("base64url"),
      transports: passkey.transports,
    })),
  });
  const issued = await challenges.issueToken({
    flowId: subject.id,
    flowExpiresAt: subject.expiresAt,
    userId: subject.userId,
    schoolId: subject.schoolId,
    sessionId: subject.sessionId,
    purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
    target: expectedChallengeTarget(subject, origin, rpId),
    secret: options.challenge,
  }, transaction);
  return Object.freeze({ challengeId: issued.id, options });
}

export async function verifyPasskeyAssertion(
  transaction: Prisma.TransactionClient,
  challenges: Pick<PasskeyServiceDependencies["challengeService"], "consumeToken">,
  subject: PasskeySubject,
  proof: { challengeId: string; flowToken: string; response: ParsedAuthenticationResponse },
  origin: string,
  verifiedAt: Date,
): Promise<boolean> {
  let challenge: string;
  try {
    challenge = decodePasskeyChallenge(proof.response.response.clientDataJSON);
  } catch {
    return false;
  }

  const passkey = await lockPasskeyByCredentialId(transaction, subject, Buffer.from(proof.response.id, "base64url"));
  if (!passkey || passkey.counter > BigInt(Number.MAX_SAFE_INTEGER)) return false;

  const rpId = relyingPartyId(subject.schoolId);
  const verification = await verifyAuthenticationResponse({
    response: toWebAuthnResponse(proof.response),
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
  }).catch(() => null);
  if (!verification?.verified) return false;

  try {
    await challenges.consumeToken({
      id: proof.challengeId,
      flowId: subject.id,
      flowToken: proof.flowToken,
      schoolId: subject.schoolId,
      sessionId: subject.sessionId,
      secret: challenge,
      purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
      target: expectedChallengeTarget(subject, origin, rpId),
    }, transaction);
  } catch (error: unknown) {
    if (error instanceof InvalidAuthenticationChallengeError) return false;
    throw error;
  }

  return recordPasskeyUse(transaction, passkey, {
    newCounter: verification.authenticationInfo.newCounter,
    deviceType: verification.authenticationInfo.credentialDeviceType,
    backedUp: verification.authenticationInfo.credentialBackedUp,
    usedAt: verifiedAt,
  });
}

function toWebAuthnResponse(parsed: ParsedAuthenticationResponse): AuthenticationResponseJSON {
  const { authenticatorAttachment, response, ...credential } = parsed;
  const { userHandle, ...assertion } = response;
  return {
    ...credential,
    ...(authenticatorAttachment === undefined ? {} : { authenticatorAttachment }),
    response: { ...assertion, ...(userHandle == null ? {} : { userHandle }) },
  };
}
