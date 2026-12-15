import { randomUUID } from "node:crypto";

import { env } from "../../config/env.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { generateOpaqueToken } from "../../shared/crypto/opaque-token.js";
import { VersionedHmacKeyRing } from "../../shared/crypto/versioned-hmac.js";
import { generateEmailOwnershipCode } from "../auth/challenges/authentication-challenge.crypto.js";
import { authenticationChallengeRepository } from "../auth/challenges/authentication-challenge.repository.js";
import { AuthenticationChallengeService } from "../auth/challenges/authentication-challenge.service.js";
import { authenticationFlowRepository } from "../auth/flows/authentication-flow.repository.js";
import { AuthenticationFlowService } from "../auth/flows/authentication-flow.service.js";
import { emailOutboxCryptography } from "./email-outbox.crypto.js";

export function timedAuthenticationEmailServices(now: () => Date) {
  return {
    challengeService: new AuthenticationChallengeService({
      repository: authenticationChallengeRepository, keyRing: new VersionedHmacKeyRing(env.AUTH_CODE_HMAC_KEYS),
      now, generateId: randomUUID, generateToken: generateOpaqueToken, generateCode: generateEmailOwnershipCode,
    }),
    flowService: new AuthenticationFlowService({
      repository: authenticationFlowRepository, now, generateId: randomUUID, generateToken: generateOpaqueToken,
    }),
  };
}

export function readAuthenticationEmailModel(message: Prisma.EmailOutboxMessageGetPayload<Record<string, never>>) {
  return emailOutboxCryptography.reveal(message, {
    encryptedTemplateModel: Buffer.from(message.encryptedTemplateModel),
    encryptionKeyVersion: message.encryptionKeyVersion,
    encryptionNonce: Buffer.from(message.encryptionNonce),
    encryptionTag: Buffer.from(message.encryptionTag),
  });
}

export function readAuthenticationEmailProof(message: Prisma.EmailOutboxMessageGetPayload<Record<string, never>>, field: string) {
  const contents = readAuthenticationEmailModel(message);
  const url = new URL(String(contents[field]));
  const fragment = new URLSearchParams(url.hash.slice(1));
  return {
    url,
    proof: {
      flowId: fragment.get("flow"), flowToken: fragment.get("flow_token"),
      challengeId: fragment.get("challenge"), challengeSecret: fragment.get("challenge_secret"),
    },
  };
}
