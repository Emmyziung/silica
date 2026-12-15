import type { Prisma } from "../../../generated/prisma/client.js";
import {
  AuthenticationChallengePurpose,
  AuthenticationFlowPurpose,
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthenticationChallengeService } from "../challenges/authentication-challenge.service.js";
import type { MfaFlowRepository } from "../mfa/mfa-flow.repository.js";
import { passkeyChallengeTarget } from "./passkey.challenge.js";
import { PasskeyAuthenticationService } from "./passkey-authentication.service.js";
import { relyingPartyId } from "./passkey.service.shared.js";

const mocks = vi.hoisted(() => ({
  completeMfaFlow: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
}));

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal()),
  verifyAuthenticationResponse: mocks.verifyAuthenticationResponse,
}));

vi.mock("../mfa/mfa-completion.js", async (importOriginal) => ({
  ...(await importOriginal()),
  completeMfaFlow: mocks.completeMfaFlow,
}));

const NOW = new Date("2026-09-03T08:00:00.000Z");
const FLOW_ID = "294867b6-92ca-470b-96b6-41f01c63d11e";
const USER_ID = "68bf9bf4-d63a-4f61-b83f-cfdb9527e325";
const SCHOOL_ID = "c9cb225b-f2be-4f8e-ab5f-4c6396b1a55f";
const CHALLENGE_ID = "852a6991-9012-44e7-a265-3a8196875f5c";
const PASSKEY_ID = "e2aaccc1-d5f4-4a8f-9f15-e17a726238bb";
const FLOW_TOKEN = Buffer.alloc(32, 15).toString("base64url");
const CHALLENGE = Buffer.alloc(32, 12).toString("base64url");
const CREDENTIAL_ID = Buffer.from("credential-id");
const ORIGIN = "http://example-school.localhost:3000";

const flow = {
  id: FLOW_ID,
  userId: USER_ID,
  schoolId: SCHOOL_ID,
  sessionId: null,
  purpose: AuthenticationFlowPurpose.LOGIN,
  passwordAuthenticatedAt: NOW,
  requiresFreshLogin: false,
  expiresAt: new Date(NOW.getTime() + 5 * 60_000),
  userRole: UserRole.SCHOOL_ADMIN,
  userStatus: UserStatus.ACTIVE,
  email: "administrator@example.test",
  passkeyCount: 1,
  hasConfirmedTotp: false,
  unusedRecoveryCodeCount: 10,
};

const storedPasskey = {
  id: PASSKEY_ID,
  credentialId: Uint8Array.from(CREDENTIAL_ID),
  publicKey: Uint8Array.from({ length: 64 }, (_, index) => index),
  counter: 7n,
  transports: ["internal"],
};

function browserResponse() {
  const encodedCredentialId = CREDENTIAL_ID.toString("base64url");

  return {
    id: encodedCredentialId,
    rawId: encodedCredentialId,
    type: "public-key" as const,
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: CHALLENGE,
          origin: ORIGIN,
        }),
        "utf8",
      ).toString("base64url"),
      authenticatorData: "YXV0aGVudGljYXRvci1kYXRh",
      signature: "c2lnbmF0dXJl",
      userHandle: null,
    },
  };
}

function harness() {
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([storedPasskey]),
    passkeyCredential: {
      findMany: vi.fn().mockResolvedValue([storedPasskey]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  } as unknown as Prisma.TransactionClient;
  const issueToken = vi.fn().mockResolvedValue({
    id: CHALLENGE_ID,
    secret: CHALLENGE,
    expiresAt: flow.expiresAt,
  });
  const consumeToken = vi.fn().mockResolvedValue({
    id: CHALLENGE_ID,
    flowId: FLOW_ID,
    userId: USER_ID,
    schoolId: SCHOOL_ID,
    purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
  });
  const withLocked = vi.fn().mockImplementation(
    async (_input, operation) => operation(flow, transaction),
  );
  const service = new PasskeyAuthenticationService({
    challengeService: {
      consumeToken,
      issueToken,
    } as unknown as Pick<
      AuthenticationChallengeService,
      "consumeToken" | "issueToken"
    >,
    flowRepository: { withLocked } as unknown as Pick<
      MfaFlowRepository,
      "withLocked"
    >,
    now: () => NOW,
  });

  return { consumeToken, issueToken, service, transaction };
}

describe("passkey authentication service", () => {
  beforeEach(() => {
    mocks.completeMfaFlow.mockReset();
    mocks.verifyAuthenticationResponse.mockReset();
  });

  it("issues exact-RP, user-verifying options for only the account credentials", async () => {
    const { issueToken, service } = harness();
    const result = await service.options(
      { flow: { id: FLOW_ID, token: FLOW_TOKEN } },
      SCHOOL_ID,
      null,
      ORIGIN,
    );

    expect(result.options).toMatchObject({
      rpId: relyingPartyId(SCHOOL_ID),
      timeout: 60_000,
      userVerification: "required",
      allowCredentials: [
        {
          id: CREDENTIAL_ID.toString("base64url"),
          transports: ["internal"],
        },
      ],
    });
    expect(result.options.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(issueToken).toHaveBeenCalledWith(
      expect.objectContaining({
        flowId: FLOW_ID,
        sessionId: null,
        secret: result.options.challenge,
        purpose: AuthenticationChallengePurpose.WEBAUTHN_AUTHENTICATION,
        target: passkeyChallengeTarget({
          ceremony: "AUTHENTICATION",
          origin: ORIGIN,
          rpId: relyingPartyId(SCHOOL_ID),
          userId: USER_ID,
        }),
      }),
      expect.anything(),
    );
  });

  it("verifies exact WebAuthn bindings and atomically advances authenticator state", async () => {
    const completion = {
      status: "AUTHENTICATED" as const,
      session: { token: "unused-in-unit-test" },
      recoveryCodes: null,
    };
    mocks.verifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: {
        newCounter: 8,
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true,
      },
    });
    mocks.completeMfaFlow.mockResolvedValue(completion);
    const { consumeToken, service, transaction } = harness();
    const response = browserResponse();
    const result = await service.verify(
      {
        flow: { id: FLOW_ID, token: FLOW_TOKEN },
        challengeId: CHALLENGE_ID,
        response,
      },
      SCHOOL_ID,
      null,
      ORIGIN,
    );

    expect(result).toBe(completion);
    expect(mocks.verifyAuthenticationResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        response: {
          ...response,
          response: {
            clientDataJSON: response.response.clientDataJSON,
            authenticatorData: response.response.authenticatorData,
            signature: response.response.signature,
          },
        },
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRPID: relyingPartyId(SCHOOL_ID),
        expectedType: "webauthn.get",
        requireUserVerification: true,
        credential: expect.objectContaining({
          id: CREDENTIAL_ID.toString("base64url"),
          counter: 7,
          transports: ["internal"],
        }),
      }),
    );
    expect(consumeToken).toHaveBeenCalledWith(
      expect.objectContaining({
        id: CHALLENGE_ID,
        secret: CHALLENGE,
        sessionId: null,
      }),
      transaction,
    );
    expect(transaction.passkeyCredential.updateMany).toHaveBeenCalledWith({
      where: { id: PASSKEY_ID, counter: 7n },
      data: {
        counter: 8n,
        deviceType: "multiDevice",
        backedUp: true,
        lastUsedAt: NOW,
      },
    });
    expect(mocks.completeMfaFlow).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        flow,
        method: "PASSKEY",
        factorChanged: false,
      }),
    );
  });
});
