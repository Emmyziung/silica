import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { SchoolStatus, UserStatus } from "../../generated/prisma/enums.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { generateOpaqueToken } from "../../shared/crypto/opaque-token.js";
import {
  authenticationChallengeService,
} from "../auth/challenges/authentication-challenge.service.js";
import { authenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { buildPlatformAuthenticationLink } from "../email/email-link.js";
import { emailOutboxCryptography } from "../email/email-outbox.crypto.js";
import { emailOutboxService } from "../email/email-outbox.service.js";
import { InvalidSchoolEmailVerificationError } from "./registration.errors.js";
import { PrismaSchoolRegistrationRepository } from "./registration.repository.js";
import { SchoolRegistrationService } from "./registration.service.js";

const rollbackMarker = new Error("ROLL_BACK_REGISTRATION_INTEGRATION_TEST");

function integrationService(
  repository: PrismaSchoolRegistrationRepository,
): SchoolRegistrationService {
  return new SchoolRegistrationService({
    acceptPassword: async (candidate) => String(candidate),
    buildVerificationLink: buildPlatformAuthenticationLink,
    challengeService: authenticationChallengeService,
    emailOutboxService,
    flowService: authenticationFlowService,
    generateId: randomUUID,
    hashAcceptedPassword: async () => "module-three-registration-password-hash",
    now: () => new Date(),
    repository,
  });
}

afterAll(async () => {
  await disconnectDatabase();
});

describe("school registration persistence", () => {
  it("commits pending identity and encrypted email atomically, then permits one verification", async () => {
    let assertionsCompleted = false;

    try {
      await managementDatabase.$transaction(async (transaction) => {
        let transactionResult: unknown;
        const repository = new PrismaSchoolRegistrationRepository(async (operation) => {
          const result = await operation(transaction);
          transactionResult = result;
          return result;
        });
        const suffix = randomUUID().slice(0, 8);
        const email = `registration-${suffix}@example.test`;
        const service = integrationService(repository);
        const registration = await service.register(
          {
            school: {
              name: "Module Three Registration School",
              slug: `module-three-registration-${suffix}`,
              timezone: "Africa/Lagos",
            },
            administrator: {
              email,
              password: "a sufficiently long integration password",
            },
          },
          { csrfVerified: true },
        );
        const school = await transaction.school.findUniqueOrThrow({
          where: { id: registration.schoolId },
          include: {
            initialAdministrator: true,
            emailOutboxMessages: true,
          },
        });
        const administrator = school.initialAdministrator;
        const outbox = school.emailOutboxMessages[0];

        expect(school.status).toBe(SchoolStatus.PENDING_EMAIL_VERIFICATION);
        expect(administrator).toMatchObject({
          schoolId: school.id,
          status: UserStatus.PENDING_VERIFICATION,
          normalizedEmail: email,
          emailVerifiedAt: null,
        });
        expect(outbox).toBeDefined();

        if (!administrator || !outbox) {
          throw new Error("Registration persistence was incomplete.");
        }

        const templateModel = emailOutboxCryptography.reveal(
          {
            id: outbox.id,
            schoolId: outbox.schoolId,
            userId: outbox.userId,
            kind: outbox.kind,
            recipientEmail: outbox.recipientEmail,
            templateAlias: outbox.templateAlias,
          },
          {
            encryptedTemplateModel: Buffer.from(
              outbox.encryptedTemplateModel,
            ),
            encryptionKeyVersion: outbox.encryptionKeyVersion,
            encryptionNonce: Buffer.from(outbox.encryptionNonce),
            encryptionTag: Buffer.from(outbox.encryptionTag),
          },
        );
        const verificationUrl = String(templateModel.verificationUrl);
        const parsedLink = new URL(verificationUrl);
        const fragment = new URLSearchParams(parsedLink.hash.slice(1));
        const credentials = {
          challengeId: fragment.get("challenge"),
          challengeSecret: fragment.get("challenge_secret"),
          flowId: fragment.get("flow"),
          flowToken: fragment.get("flow_token"),
        };

        expect(parsedLink.search).toBe("");
        expect(
          Buffer.from(outbox.encryptedTemplateModel).toString("utf8"),
        ).not.toContain(String(credentials.challengeSecret));

        await expect(service.verifyEmail({
          ...credentials,
          challengeSecret: generateOpaqueToken(),
        })).rejects.toBeInstanceOf(InvalidSchoolEmailVerificationError);
        expect(transactionResult).toBeNull();
        const rejectedChallenge = await transaction.authenticationChallenge.findUniqueOrThrow({
          where: { id: String(credentials.challengeId) },
        });
        expect(rejectedChallenge).toMatchObject({ attemptCount: 1, consumedAt: null });

        await expect(service.verifyEmail(credentials)).resolves.toEqual({
          schoolId: school.id,
          status: SchoolStatus.PENDING_PLATFORM_APPROVAL,
        });
        await expect(service.verifyEmail(credentials)).rejects.toBeInstanceOf(
          InvalidSchoolEmailVerificationError,
        );

        const verifiedSchool = await transaction.school.findUniqueOrThrow({
          where: { id: school.id },
          include: { initialAdministrator: true },
        });
        expect(verifiedSchool.status).toBe(
          SchoolStatus.PENDING_PLATFORM_APPROVAL,
        );
        expect(
          verifiedSchool.initialAdministrator?.emailVerifiedAt,
        ).not.toBeNull();
        expect(verifiedSchool.initialAdministrator?.status).toBe(
          UserStatus.PENDING_VERIFICATION,
        );

        assertionsCompleted = true;
        throw rollbackMarker;
      });
    } catch (error: unknown) {
      if (error !== rollbackMarker) {
        throw error;
      }
    }

    expect(assertionsCompleted).toBe(true);
  });
});
