import { describe, expect, it } from "vitest";

import { EmailOutboxKind } from "../../generated/prisma/enums.js";
import { VersionedAeadKeyRing } from "../../shared/crypto/versioned-aead.js";
import {
  EmailOutboxCryptography,
  InvalidEmailTemplateModelError,
} from "./email-outbox.crypto.js";

const KEY = Buffer.alloc(32, 21).toString("base64url");
const identity = {
  id: "f0f88270-c78f-42f2-aac1-fb68e3c485a2",
  schoolId: "ae782a14-6713-497c-95c5-046f42b74a39",
  userId: "5b1238bf-0ff4-43d8-a8cd-1bddae55b755",
  kind: EmailOutboxKind.SCHOOL_EMAIL_VERIFICATION,
  recipientEmail: "admin@example.test",
  templateAlias: "school-email-verification",
} as const;

describe("email outbox cryptography", () => {
  it("round-trips a model while binding every delivery field", () => {
    const cryptography = new EmailOutboxCryptography(
      new VersionedAeadKeyRing(`v1=${KEY}`),
    );
    const model = {
      schoolName: "Example School",
      verificationUrl: "https://app.example.test/verify#secret=value",
    };
    const protectedModel = cryptography.protect(identity, model);

    expect(protectedModel.encryptedTemplateModel.toString("utf8")).not.toContain(
      "secret=value",
    );
    expect(cryptography.reveal(identity, protectedModel)).toEqual(model);
    expect(() =>
      cryptography.reveal(
        { ...identity, recipientEmail: "attacker@example.test" },
        protectedModel,
      ),
    ).toThrow(InvalidEmailTemplateModelError);
  });

  it("rejects non-JSON and oversized template models", () => {
    const cryptography = new EmailOutboxCryptography(
      new VersionedAeadKeyRing(`v1=${KEY}`),
    );

    expect(() => cryptography.protect(identity, { secret: 1n })).toThrow(
      InvalidEmailTemplateModelError,
    );
    expect(() =>
      cryptography.protect(identity, { content: "x".repeat(33_000) }),
    ).toThrow(InvalidEmailTemplateModelError);
  });
});
