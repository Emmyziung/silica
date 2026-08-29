import { createHmac } from "node:crypto";

import {
  versionedKeyConfigurationSchema,
  VersionedKeyRing,
} from "./versioned-key.js";

export const hmacKeyConfigurationSchema = versionedKeyConfigurationSchema;

export class VersionedHmacKeyRing extends VersionedKeyRing {
  digestWithActiveKey(message: Uint8Array): {
    digest: Buffer;
    version: string;
  } {
    const digest = this.digest(this.activeVersion, message);

    if (!digest) {
      throw new Error("The active HMAC key is unavailable.");
    }

    return { digest, version: this.activeVersion };
  }

  digest(version: string, message: Uint8Array): Buffer | null {
    const key = this.keyFor(version);

    return key ? createHmac("sha256", key).update(message).digest() : null;
  }
}
