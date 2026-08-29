import { z } from "zod";

const KEY_VERSION_PATTERN = /^[a-z0-9][a-z0-9._-]{0,15}$/u;
const BASE64URL_32_BYTE_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const MAXIMUM_RETAINED_KEYS = 4;

export interface ParsedVersionedKey {
  key: Buffer;
  version: string;
}

export function parseVersionedKeyConfiguration(
  configuration: string,
): ParsedVersionedKey[] {
  const encodedEntries = configuration.split(",");

  if (
    encodedEntries.length === 0 ||
    encodedEntries.length > MAXIMUM_RETAINED_KEYS
  ) {
    throw new Error("must contain between one and four versioned keys");
  }

  const versions = new Set<string>();

  return encodedEntries.map((entry) => {
    const separatorIndex = entry.indexOf("=");
    const version = entry.slice(0, separatorIndex);
    const encodedKey = entry.slice(separatorIndex + 1);

    if (
      separatorIndex === -1 ||
      !KEY_VERSION_PATTERN.test(version) ||
      versions.has(version)
    ) {
      throw new Error("contains an invalid or duplicate key version");
    }

    if (!BASE64URL_32_BYTE_KEY_PATTERN.test(encodedKey)) {
      throw new Error("each key must be 32 bytes encoded as base64url");
    }

    const key = Buffer.from(encodedKey, "base64url");

    if (key.length !== 32 || key.toString("base64url") !== encodedKey) {
      throw new Error("each key must be canonical 32-byte base64url");
    }

    versions.add(version);

    return { key, version };
  });
}

export const versionedKeyConfigurationSchema = z
  .string()
  .trim()
  .min(1)
  .superRefine((configuration, context) => {
    try {
      parseVersionedKeyConfiguration(configuration);
    } catch (error: unknown) {
      context.addIssue({
        code: "custom",
        message:
          error instanceof Error
            ? error.message
            : "contains invalid versioned keys",
      });
    }
  });

export class VersionedKeyRing {
  readonly activeVersion: string;
  readonly #keys: ReadonlyMap<string, Buffer>;

  constructor(configuration: string) {
    const parsedConfiguration = versionedKeyConfigurationSchema.parse(configuration);
    const entries = parseVersionedKeyConfiguration(parsedConfiguration);
    const activeEntry = entries[0];

    if (!activeEntry) {
      throw new Error("At least one versioned key is required.");
    }

    this.activeVersion = activeEntry.version;
    this.#keys = new Map(entries.map(({ key, version }) => [version, key]));
  }

  protected keyFor(version: string): Buffer | null {
    const key = this.#keys.get(version);

    return key ? Buffer.from(key) : null;
  }
}
