import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

import { VersionedKeyRing } from "./versioned-key.js";

const AES_GCM_NONCE_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;

export interface EncryptedPayload {
  ciphertext: Buffer;
  keyVersion: string;
  nonce: Buffer;
  tag: Buffer;
}

export class PayloadDecryptionError extends Error {
  constructor() {
    super("The encrypted payload could not be authenticated.");
    this.name = "PayloadDecryptionError";
  }
}

export class VersionedAeadKeyRing extends VersionedKeyRing {
  encrypt(
    plaintext: Uint8Array,
    associatedData: Uint8Array,
    generateNonce: (size: number) => Buffer = randomBytes,
  ): EncryptedPayload {
    const key = this.keyFor(this.activeVersion);
    const nonce = generateNonce(AES_GCM_NONCE_BYTES);

    if (!key || nonce.length !== AES_GCM_NONCE_BYTES) {
      throw new Error("The active encryption key or nonce is unavailable.");
    }

    const cipher = createCipheriv("aes-256-gcm", key, nonce, {
      authTagLength: AES_GCM_TAG_BYTES,
    });
    cipher.setAAD(Buffer.from(associatedData), {
      plaintextLength: plaintext.byteLength,
    });
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
    ]);

    return {
      ciphertext,
      keyVersion: this.activeVersion,
      nonce,
      tag: cipher.getAuthTag(),
    };
  }

  decrypt(payload: EncryptedPayload, associatedData: Uint8Array): Buffer {
    const key = this.keyFor(payload.keyVersion);

    if (
      !key ||
      payload.nonce.length !== AES_GCM_NONCE_BYTES ||
      payload.tag.length !== AES_GCM_TAG_BYTES
    ) {
      throw new PayloadDecryptionError();
    }

    try {
      const decipher = createDecipheriv("aes-256-gcm", key, payload.nonce, {
        authTagLength: AES_GCM_TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(associatedData), {
        plaintextLength: payload.ciphertext.byteLength,
      });
      decipher.setAuthTag(payload.tag);

      return Buffer.concat([
        decipher.update(payload.ciphertext),
        decipher.final(),
      ]);
    } catch {
      throw new PayloadDecryptionError();
    }
  }
}
