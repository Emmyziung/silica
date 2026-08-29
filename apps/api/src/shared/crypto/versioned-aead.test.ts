import { describe, expect, it } from "vitest";

import {
  PayloadDecryptionError,
  VersionedAeadKeyRing,
} from "./versioned-aead.js";

const OLD_KEY = Buffer.alloc(32, 12).toString("base64url");
const NEW_KEY = Buffer.alloc(32, 13).toString("base64url");

describe("versioned authenticated encryption", () => {
  it("decrypts an old payload after rotation and authenticates context", () => {
    const issuer = new VersionedAeadKeyRing(`v1=${OLD_KEY}`);
    const rotated = new VersionedAeadKeyRing(
      `v2=${NEW_KEY},v1=${OLD_KEY}`,
    );
    const plaintext = Buffer.from('{"verificationUrl":"secret"}', "utf8");
    const associatedData = Buffer.from("outbox-id|recipient@example.test", "utf8");
    const encrypted = issuer.encrypt(plaintext, associatedData);

    expect(encrypted.keyVersion).toBe("v1");
    expect(encrypted.nonce).toHaveLength(12);
    expect(encrypted.tag).toHaveLength(16);
    expect(encrypted.ciphertext.toString("utf8")).not.toContain(
      "verificationUrl",
    );
    expect(rotated.decrypt(encrypted, associatedData)).toEqual(plaintext);
    expect(() =>
      rotated.decrypt(encrypted, Buffer.from("different context", "utf8")),
    ).toThrow(PayloadDecryptionError);
  });

  it("rejects modified ciphertext, tags, and retired key versions", () => {
    const keyRing = new VersionedAeadKeyRing(`v1=${OLD_KEY}`);
    const associatedData = Buffer.from("bound context", "utf8");
    const encrypted = keyRing.encrypt(
      Buffer.from("sensitive template model", "utf8"),
      associatedData,
    );
    const modifiedCiphertext = Buffer.from(encrypted.ciphertext);
    modifiedCiphertext[0] = (modifiedCiphertext[0] ?? 0) ^ 1;

    expect(() =>
      keyRing.decrypt(
        { ...encrypted, ciphertext: modifiedCiphertext },
        associatedData,
      ),
    ).toThrow(PayloadDecryptionError);
    expect(() =>
      keyRing.decrypt(
        { ...encrypted, keyVersion: "retired" },
        associatedData,
      ),
    ).toThrow(PayloadDecryptionError);
  });
});
