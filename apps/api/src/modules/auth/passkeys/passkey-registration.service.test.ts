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
import { PasskeyRegistrationService } from "./passkey-registration.service.js";
import { relyingPartyId } from "./passkey.service.shared.js";

const mocks = vi.hoisted(() => ({
  completeMfaFlow: vi.fn(),
  verifyRegistrationResponse: vi.fn(),
}));

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal()),
  verifyRegistrationResponse: mocks.verifyRegistrationResponse,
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
const FLOW_TOKEN = Buffer.alloc(32, 15).toString("base64url");
const CHALLENGE = Buffer.alloc(32, 12).toString("base64url");
const ORIGIN = "http://example-school.localhost:3000";

const flow = {
  id: FLOW_ID,
  userId: USER_ID,
  schoolId: SCHOOL_ID,
  sessionId: null,
  purpose: AuthenticationFlowPurpose.MFA_ENROLLMENT,
  passwordAuthenticatedAt: NOW,
  expiresAt: new Date(NOW.getTime() + 5 * 60_000),
  userRole: UserRole.SCHOOL_ADMIN,
  userStatus: UserStatus.PENDING_VERIFICATION,
  email: "administrator@example.test",
  passkeyCount: 0,
  hasConfirmedTotp: false,
  unusedRecoveryCodeCount: 0,
};

function browserResponse() {
  return {
    id: "Y3JlZGVudGlhbC1pZA",
    rawId: "Y3JlZGVudGlhbC1pZA",
    type: "public-key" as const,
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({ challenge: CHALLENGE }),
        "utf8",
      ).toString("base64url"),
      attestationObject: "YXR0ZXN0YXRpb24",
      transports: ["internal" as const],
    },
  };
}

function harness(passkeys: readonly {
  id: string;
  credentialId: Uint8Array;
  publicKey: Uint8Array;
  counter: bigint;
  transports: string[];
}[] = []) {
  const transaction = {
    passkeyCredential: {
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue(passkeys),
    },
    securityEvent: { create: vi.fn().mockResolvedValue({}) },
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
    purpose: AuthenticationChallengePurpose.WEBAUTHN_REGISTRATION,
  });
  const withLocked = vi.fn().mockImplementation(
    async (_input, operation) => operation(flow, transaction),
  );
  const service = new PasskeyRegistrationService({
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

  return { consumeToken, issueToken, service, transaction, withLocked };
}

describe("passkey registration service", () => {
  beforeEach(() => {
    mocks.completeMfaFlow.mockReset();
    mocks.verifyRegistrationResponse.mockReset();
  });

  it("issues exact-RP, user-verifying registration options and excludes existing credentials", async () => {
    const existingCredential = Uint8Array.from(Buffer.from("existing-id"));
    const { issueToken, service } = harness([
      {
        id: "1b50163f-55bd-4c00-b281-8ed868cd42cf",
        credentialId: existingCredential,
        publicKey: Uint8Array.from([1]),
        counter: 0n,
        transports: ["internal"],
      },
    ]);
    const result = await service.options(
      { flow: { id: FLOW_ID, token: FLOW_TOKEN }, name: "MacBook" },
      SCHOOL_ID,
      null,
      ORIGIN,
    );

    expect(result.options).toMatchObject({
      rp: { id: relyingPartyId(SCHOOL_ID) },
      timeout: 60_000,
      attestation: "none",
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      excludeCredentials: [
        {
          id: Buffer.from(existingCredential).toString("base64url"),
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
        purpose: AuthenticationChallengePurpose.WEBAUTHN_REGISTRATION,
        target: passkeyChallengeTarget({
          ceremony: "REGISTRATION",
          origin: ORIGIN,
          rpId: relyingPartyId(SCHOOL_ID),
          userId: USER_ID,
          name: "MacBook",
        }),
      }),
      expect.anything(),
    );
  });

  it("verifies the exact challenge, origin, RP, ceremony, presence, and user verification", async () => {
    const completion = {
      status: "ADDITIONAL_PASSKEY_REQUIRED" as const,
      remainingPasskeys: 1,
    };
    mocks.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: "Y3JlZGVudGlhbC1pZA",
          publicKey: Uint8Array.from({ length: 64 }, (_, index) => index),
          counter: 0,
          transports: ["internal"],
        },
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true,
        aaguid: "00000000-0000-0000-0000-000000000000",
      },
    });
    mocks.completeMfaFlow.mockResolvedValue(completion);
    const { consumeToken, service, transaction } = harness();
    const response = browserResponse();
    const result = await service.verify(
      {
        flow: { id: FLOW_ID, token: FLOW_TOKEN },
        challengeId: CHALLENGE_ID,
        name: "MacBook",
        response,
      },
      SCHOOL_ID,
      null,
      ORIGIN,
    );

    expect(result).toBe(completion);
    expect(mocks.verifyRegistrationResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRPID: relyingPartyId(SCHOOL_ID),
        expectedType: "webauthn.create",
        requireUserPresence: true,
        requireUserVerification: true,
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
    expect(transaction.passkeyCredential.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: USER_ID,
        schoolId: SCHOOL_ID,
        name: "MacBook",
        credentialId: expect.any(Uint8Array),
        publicKey: expect.any(Uint8Array),
        counter: 0n,
        backedUp: true,
      }),
    });
    expect(mocks.completeMfaFlow).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        flow,
        method: "PASSKEY",
        factorChanged: true,
        passkeyCountAfter: 1,
      }),
    );
  });
});
