import { createHash } from "node:crypto";

import {
  postmarkWebhookRepository,
  type PostmarkWebhookRepository,
} from "./postmark-webhook.repository.js";
import {
  postmarkWebhookSchema,
  type PostmarkWebhook,
} from "./postmark-webhook.schema.js";

interface PostmarkWebhookServiceDependencies {
  now: () => Date;
  repository: PostmarkWebhookRepository;
}

const defaultDependencies: PostmarkWebhookServiceDependencies = {
  now: () => new Date(),
  repository: postmarkWebhookRepository,
};

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map(
      (key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`,
    );

  return `{${entries.join(",")}}`;
}

function fingerprint(webhook: PostmarkWebhook): Buffer {
  return createHash("sha256")
    .update("silica-postmark-webhook-v1\0", "utf8")
    .update(canonicalJson(webhook), "utf8")
    .digest();
}

export class PostmarkWebhookService {
  constructor(
    private readonly dependencies: PostmarkWebhookServiceDependencies =
      defaultDependencies,
  ) {}

  async process(input: unknown): Promise<{ duplicate: boolean }> {
    const webhook = postmarkWebhookSchema.parse(input);
    const result = await this.dependencies.repository.record({
      eventFingerprint: fingerprint(webhook),
      eventType: webhook.RecordType,
      recipientSuppressed: webhook.RecordType === "SpamComplaint" ||
        (webhook.RecordType === "Bounce" && (webhook.Inactive === true || webhook.TypeCode === 1)),
      outboxId: webhook.Metadata?.outboxId ?? null,
      providerMessageId: webhook.MessageID,
      receivedAt: this.dependencies.now(),
    });

    return Object.freeze({ duplicate: result.duplicate });
  }
}

export const postmarkWebhookService = new PostmarkWebhookService();
