import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import type { EmailOutboxKind } from "../../generated/prisma/enums.js";
import { EMAIL_TEMPLATE_ALIAS } from "./email-outbox.constants.js";
import {
  emailOutboxCryptography,
  type EmailOutboxCryptography,
} from "./email-outbox.crypto.js";
import {
  emailOutboxRepository,
  type EmailOutboxRepository,
} from "./email-outbox.repository.js";

const recipientEmailSchema = z.string().trim().toLowerCase().email().max(320);

interface EmailOutboxServiceDependencies {
  cryptography: EmailOutboxCryptography;
  generateId: () => string;
  now: () => Date;
  repository: EmailOutboxRepository;
}

const defaultDependencies: EmailOutboxServiceDependencies = {
  cryptography: emailOutboxCryptography,
  generateId: randomUUID,
  now: () => new Date(),
  repository: emailOutboxRepository,
};

export class EmailOutboxService {
  constructor(
    private readonly dependencies: EmailOutboxServiceDependencies =
      defaultDependencies,
  ) {}

  async enqueue(
    input: {
      schoolId: string | null;
      userId: string | null;
      kind: EmailOutboxKind;
      recipientEmail: unknown;
      templateModel: unknown;
    },
    transaction?: Prisma.TransactionClient,
  ): Promise<{ id: string }> {
    const id = this.dependencies.generateId();
    const createdAt = this.dependencies.now();
    const recipientEmail = recipientEmailSchema.parse(input.recipientEmail);
    const templateAlias = EMAIL_TEMPLATE_ALIAS[input.kind];
    const identity = {
      id,
      schoolId: input.schoolId,
      userId: input.userId,
      kind: input.kind,
      recipientEmail,
      templateAlias,
    };
    const protectedModel = this.dependencies.cryptography.protect(
      identity,
      input.templateModel,
    );

    await this.dependencies.repository.enqueue(
      {
        ...identity,
        ...protectedModel,
        createdAt,
      },
      transaction,
    );

    return Object.freeze({ id });
  }
}

export const emailOutboxService = new EmailOutboxService();
