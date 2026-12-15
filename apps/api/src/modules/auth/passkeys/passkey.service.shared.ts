import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";

import { env } from "../../../config/env.js";
import { AuthenticationFlowPurpose } from "../../../generated/prisma/enums.js";
import { parseOpaqueToken } from "../../../shared/crypto/opaque-token.js";
import {
  authenticationChallengeService,
  type AuthenticationChallengeService,
} from "../challenges/authentication-challenge.service.js";
import {
  mfaFlowRepository,
  type MfaFlowRepository,
} from "../mfa/mfa-flow.repository.js";

export const PASSKEY_REGISTRATION_PURPOSES = new Set([
  AuthenticationFlowPurpose.MFA_ENROLLMENT,
  AuthenticationFlowPurpose.PLATFORM_BOOTSTRAP,
]);

export const PASSKEY_AUTHENTICATION_PURPOSES = new Set([
  AuthenticationFlowPurpose.LOGIN,
  AuthenticationFlowPurpose.STEP_UP,
]);

export const PASSKEY_TIMEOUT_MILLISECONDS = 60_000;

export interface PasskeyServiceDependencies {
  challengeService: Pick<
    AuthenticationChallengeService,
    "consumeToken" | "issueToken"
  >;
  flowRepository: Pick<MfaFlowRepository, "withLocked">;
  now: () => Date;
}

export const defaultPasskeyDependencies: PasskeyServiceDependencies = {
  challengeService: authenticationChallengeService,
  flowRepository: mfaFlowRepository,
  now: () => new Date(),
};

export function relyingPartyId(schoolId: string | null): string {
  return schoolId === null
    ? env.PLATFORM_WEBAUTHN_RP_ID ?? new URL(env.PLATFORM_APP_ORIGIN).hostname
    : env.WEBAUTHN_RP_ID ?? "localhost";
}

export function decodePasskeyChallenge(clientDataJSON: string): string {
  const clientData = decodeClientDataJSON(clientDataJSON);
  if ((clientData.crossOrigin !== undefined && clientData.crossOrigin !== false) ||
    clientData.topOrigin !== undefined) {
    throw new Error("Passkeys require a same-origin browser context.");
  }
  return parseOpaqueToken(clientData.challenge);
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
