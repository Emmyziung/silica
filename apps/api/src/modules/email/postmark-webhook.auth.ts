import { createHash, timingSafeEqual } from "node:crypto";

import { canonicalIpAddress } from "../../shared/http/ip-address.js";

export class InvalidPostmarkWebhookRequestError extends Error {
  constructor() {
    super("The webhook request could not be authenticated.");
    this.name = "InvalidPostmarkWebhookRequestError";
  }
}

interface PostmarkWebhookAuthenticatorOptions {
  allowedIps: readonly string[];
  password: string;
  requireHttps: boolean;
  username: string;
}

function credentialDigest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function parseBasicAuthorization(header: string | undefined): {
  password: string;
  username: string;
} | null {
  if (!header || !header.startsWith("Basic ")) {
    return null;
  }

  const encoded = header.slice("Basic ".length);

  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
    return null;
  }

  let decoded: string;

  try {
    const bytes = Buffer.from(encoded, "base64");

    if (bytes.toString("base64") !== encoded) {
      return null;
    }

    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  const separator = decoded.indexOf(":");

  if (separator <= 0) {
    return null;
  }

  return {
    username: decoded.slice(0, separator),
    password: decoded.slice(separator + 1),
  };
}

export class PostmarkWebhookAuthenticator {
  readonly #allowedIps: ReadonlySet<string>;
  readonly #passwordDigest: Buffer;
  readonly #requireHttps: boolean;
  readonly #usernameDigest: Buffer;

  constructor(options: PostmarkWebhookAuthenticatorOptions) {
    this.#allowedIps = new Set(options.allowedIps.map(canonicalIpAddress).filter((address) => address !== undefined));
    this.#passwordDigest = credentialDigest(options.password);
    this.#requireHttps = options.requireHttps;
    this.#usernameDigest = credentialDigest(options.username);
  }

  authenticate(input: {
    authorization: string | undefined;
    clientIp: string;
    secure: boolean;
  }): void {
    const credentials = parseBasicAuthorization(input.authorization);
    const clientIp = canonicalIpAddress(input.clientIp);
    const allowedIp = clientIp !== undefined && this.#allowedIps.has(clientIp);
    const usernameMatches = timingSafeEqual(
      credentialDigest(credentials?.username ?? ""),
      this.#usernameDigest,
    );
    const passwordMatches = timingSafeEqual(
      credentialDigest(credentials?.password ?? ""),
      this.#passwordDigest,
    );

    if (
      (this.#requireHttps && !input.secure) ||
      !allowedIp ||
      !usernameMatches ||
      !passwordMatches
    ) {
      throw new InvalidPostmarkWebhookRequestError();
    }
  }
}
