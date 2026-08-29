import { TextDecoder } from "node:util";

import { env } from "../../config/env.js";
import type { EmailOutboxKind } from "../../generated/prisma/enums.js";
import {
  type EncryptedPayload,
  PayloadDecryptionError,
  VersionedAeadKeyRing,
} from "../../shared/crypto/versioned-aead.js";
import {
  emailTemplateModelSchema,
  type EmailTemplateModel,
} from "./email.types.js";

const MAXIMUM_TEMPLATE_MODEL_BYTES = 32_768;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export interface EmailOutboxIdentity {
  id: string;
  schoolId: string | null;
  userId: string | null;
  kind: EmailOutboxKind;
  recipientEmail: string;
  templateAlias: string;
}

export interface ProtectedEmailTemplateModel {
  encryptedTemplateModel: Buffer;
  encryptionKeyVersion: string;
  encryptionNonce: Buffer;
  encryptionTag: Buffer;
}

export class InvalidEmailTemplateModelError extends Error {
  constructor() {
    super("The email template model is invalid.");
    this.name = "InvalidEmailTemplateModelError";
  }
}

function encodeField(value: string | null): string {
  if (value === null) {
    return "-";
  }

  return `${Buffer.byteLength(value, "utf8")}:${value}`;
}

function associatedData(identity: EmailOutboxIdentity): Buffer {
  return Buffer.from(
    [
      "silica-email-outbox-v1",
      identity.id,
      identity.schoolId,
      identity.userId,
      identity.kind,
      identity.recipientEmail,
      identity.templateAlias,
    ]
      .map(encodeField)
      .join("|"),
    "utf8",
  );
}

function serializeTemplateModel(model: unknown): Buffer {
  const parsed = emailTemplateModelSchema.safeParse(model);

  if (!parsed.success) {
    throw new InvalidEmailTemplateModelError();
  }

  try {
    const encoded = Buffer.from(JSON.stringify(parsed.data), "utf8");

    if (
      encoded.byteLength === 0 ||
      encoded.byteLength > MAXIMUM_TEMPLATE_MODEL_BYTES
    ) {
      throw new InvalidEmailTemplateModelError();
    }

    return encoded;
  } catch (error: unknown) {
    if (error instanceof InvalidEmailTemplateModelError) {
      throw error;
    }

    throw new InvalidEmailTemplateModelError();
  }
}

export class EmailOutboxCryptography {
  constructor(private readonly keyRing: VersionedAeadKeyRing) {}

  protect(
    identity: EmailOutboxIdentity,
    model: unknown,
  ): ProtectedEmailTemplateModel {
    const encrypted = this.keyRing.encrypt(
      serializeTemplateModel(model),
      associatedData(identity),
    );

    return {
      encryptedTemplateModel: encrypted.ciphertext,
      encryptionKeyVersion: encrypted.keyVersion,
      encryptionNonce: encrypted.nonce,
      encryptionTag: encrypted.tag,
    };
  }

  reveal(
    identity: EmailOutboxIdentity,
    protectedModel: ProtectedEmailTemplateModel,
  ): EmailTemplateModel {
    let plaintext: Buffer | undefined;

    try {
      const encryptedPayload: EncryptedPayload = {
        ciphertext: protectedModel.encryptedTemplateModel,
        keyVersion: protectedModel.encryptionKeyVersion,
        nonce: protectedModel.encryptionNonce,
        tag: protectedModel.encryptionTag,
      };
      plaintext = this.keyRing.decrypt(
        encryptedPayload,
        associatedData(identity),
      );

      if (plaintext.byteLength > MAXIMUM_TEMPLATE_MODEL_BYTES) {
        throw new InvalidEmailTemplateModelError();
      }

      const decoded = utf8Decoder.decode(plaintext);
      return emailTemplateModelSchema.parse(JSON.parse(decoded));
    } catch (error: unknown) {
      if (error instanceof InvalidEmailTemplateModelError) {
        throw error;
      }

      if (error instanceof PayloadDecryptionError) {
        throw new InvalidEmailTemplateModelError();
      }

      throw new InvalidEmailTemplateModelError();
    } finally {
      plaintext?.fill(0);
    }
  }
}

export const emailOutboxCryptography = new EmailOutboxCryptography(
  new VersionedAeadKeyRing(env.EMAIL_OUTBOX_ENCRYPTION_KEYS),
);
