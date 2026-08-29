import type { Options } from "@node-rs/argon2";

export const MINIMUM_PASSWORD_LENGTH = 15;
export const MAXIMUM_PASSWORD_LENGTH = 128;

export const PASSWORD_HASH_OPTIONS = Object.freeze({
  // @node-rs/argon2 Algorithm.Argon2id and Version.V0x13. Its declarations
  // use ambient const enums, which strict isolated ESM cannot import safely.
  algorithm: 2,
  version: 1,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} satisfies Options);

// This value is not a credential. It gives nonexistent-account login attempts
// the same Argon2id work factor as real-account password verification.
export const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$YgG+fJhfdNQ4uH6fEz9hsQ$LDX9VeNZpVWnLV9NRucYMwE0vkO8D+2Of7X+PKViuh4";
