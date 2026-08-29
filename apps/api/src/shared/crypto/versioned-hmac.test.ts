import { describe, expect, it } from "vitest";

import {
  hmacKeyConfigurationSchema,
  VersionedHmacKeyRing,
} from "./versioned-hmac.js";

const KEY_ONE = Buffer.alloc(32, 1).toString("base64url");
const KEY_TWO = Buffer.alloc(32, 2).toString("base64url");

describe("versioned HMAC key ring", () => {
  it("uses the first configured key for creation and retains older keys", () => {
    const keyRing = new VersionedHmacKeyRing(
      `v2=${KEY_TWO},v1=${KEY_ONE}`,
    );
    const message = Buffer.from("email ownership challenge", "utf8");
    const active = keyRing.digestWithActiveKey(message);

    expect(active.version).toBe("v2");
    expect(active.digest).toHaveLength(32);
    expect(keyRing.digest("v2", message)).toEqual(active.digest);
    expect(keyRing.digest("v1", message)).not.toEqual(active.digest);
    expect(keyRing.digest("retired", message)).toBeNull();
  });

  it("rejects duplicate versions, invalid names, and non-32-byte keys", () => {
    for (const configuration of [
      `v1=${KEY_ONE},v1=${KEY_TWO}`,
      `INVALID VERSION=${KEY_ONE}`,
      "v1=dG9vLXNob3J0",
      "",
    ]) {
      expect(hmacKeyConfigurationSchema.safeParse(configuration).success).toBe(
        false,
      );
    }
  });
});
