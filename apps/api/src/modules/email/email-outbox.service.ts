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
  enqueueEmailBatch,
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

type EmailInput = {
  schoolId: string | null;
  userId: string | null;
  kind: EmailOutboxKind;
  recipientEmail: unknown;
  templateModel: unknown;
};

export class EmailOutboxService {
  constructor(private readonly dependencies: EmailOutboxServiceDependencies = defaultDependencies) {}

  private prepare(input: EmailInput) {
    const identity = {
      id: this.dependencies.generateId(), schoolId: input.schoolId, userId: input.userId, kind: input.kind,
      recipientEmail: recipientEmailSchema.parse(input.recipientEmail), templateAlias: EMAIL_TEMPLATE_ALIAS[input.kind],
    };
    return { ...identity, ...this.dependencies.cryptography.protect(identity, input.templateModel), createdAt: this.dependencies.now() };
  }

  async enqueue(input: EmailInput, transaction?: Prisma.TransactionClient): Promise<{ id: string }> {
    const prepared = this.prepare(input);
    await this.dependencies.repository.enqueue(prepared, transaction);
    return Object.freeze({ id: prepared.id });
  }

  async enqueueBatch(inputs: EmailInput[], transaction: Prisma.TransactionClient) {
    const prepared = inputs.map((input) => this.prepare(input));
    if (prepared.length) await enqueueEmailBatch(transaction, prepared);
    return prepared.map(({ id }) => id);
  }
}

export const emailOutboxService = new EmailOutboxService();
