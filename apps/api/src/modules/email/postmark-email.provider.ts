import { z } from "zod";

import { env } from "../../config/env.js";
import { renderReportCardEmail } from "./report-card-email.js";
import { EmailProviderError } from "./email-provider.errors.js";
import type {
  EmailDeliveryReceipt,
  EmailProvider,
  EmailTemplateMessage,
} from "./email.types.js";

const POSTMARK_TEMPLATE_ENDPOINT =
  "https://api.postmarkapp.com/email/withTemplate";
const POSTMARK_EMAIL_ENDPOINT = "https://api.postmarkapp.com/email";
const MAXIMUM_PROVIDER_RESPONSE_BYTES = 65_536;

const postmarkResponseSchema = z.object({
  ErrorCode: z.number().int(),
  MessageID: z.string().trim().min(1).max(160),
});

interface PostmarkEmailProviderOptions {
  fetchImplementation?: typeof fetch;
  fromEmail: string;
  messageStream: string;
  serverToken: string;
  timeoutMilliseconds?: number;
}

async function readBoundedResponse(response: Response): Promise<string> {
  const declaredLength = Number.parseInt(
    response.headers.get("content-length") ?? "0",
    10,
  );

  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAXIMUM_PROVIDER_RESPONSE_BYTES
  ) {
    throw new EmailProviderError("POSTMARK_RESPONSE_TOO_LARGE", true);
  }

  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let responseBody = "";
  let receivedBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      receivedBytes += value.byteLength;

      if (receivedBytes > MAXIMUM_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel();
        throw new EmailProviderError("POSTMARK_RESPONSE_TOO_LARGE", true);
      }

      responseBody += decoder.decode(value, { stream: true });
    }

    return responseBody + decoder.decode();
  } catch (error: unknown) {
    if (error instanceof EmailProviderError) {
      throw error;
    }

    throw new EmailProviderError("POSTMARK_INVALID_RESPONSE", true);
  } finally {
    reader.releaseLock();
  }
}

function isRetryableStatus(status: number): boolean {
  return [408, 425, 429].includes(status) || status >= 500;
}

export class PostmarkEmailProvider implements EmailProvider {
  readonly #fetch: typeof fetch;
  readonly #fromEmail: string;
  readonly #messageStream: string;
  readonly #serverToken: string;
  readonly #timeoutMilliseconds: number;

  constructor(options: PostmarkEmailProviderOptions) {
    this.#fetch = options.fetchImplementation ?? fetch;
    this.#fromEmail = options.fromEmail;
    this.#messageStream = options.messageStream;
    this.#serverToken = options.serverToken;
    this.#timeoutMilliseconds = options.timeoutMilliseconds ?? 5_000;
  }

  async sendTemplate(
    message: EmailTemplateMessage,
  ): Promise<EmailDeliveryReceipt> {
    const reportCard = message.kind === "REPORT_CARD_ISSUED";
    const content = reportCard ? renderReportCardEmail(message.templateModel) :
      { TemplateAlias: message.templateAlias, TemplateModel: message.templateModel };
    let response: Response;

    try {
      response = await this.#fetch(reportCard ? POSTMARK_EMAIL_ENDPOINT : POSTMARK_TEMPLATE_ENDPOINT, {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "silica-school-saas-email/1.0",
          "X-Postmark-Server-Token": this.#serverToken,
        },
        body: JSON.stringify({
          From: this.#fromEmail,
          To: message.recipientEmail,
          ...content,
          TrackOpens: false,
          TrackLinks: "None",
          MessageStream: this.#messageStream,
          Metadata: {
            outboxId: message.outboxId,
            kind: message.kind,
          },
        }),
        signal: AbortSignal.timeout(this.#timeoutMilliseconds),
      });
    } catch {
      throw new EmailProviderError("POSTMARK_NETWORK_ERROR", true);
    }

    const responseBody = await readBoundedResponse(response);

    if (!response.ok) {
      if (response.status === 422) {
        let body: unknown;
        try { body = JSON.parse(responseBody); } catch { /* Treat malformed errors as an HTTP failure. */ }
        if (z.object({ ErrorCode: z.literal(406) }).safeParse(body).success) {
          throw new EmailProviderError("POSTMARK_ERROR_406", false);
        }
      }
      throw new EmailProviderError(
        `POSTMARK_HTTP_${response.status}`,
        isRetryableStatus(response.status),
      );
    }

    let parsedResponse: z.infer<typeof postmarkResponseSchema>;

    try {
      parsedResponse = postmarkResponseSchema.parse(JSON.parse(responseBody));
    } catch {
      throw new EmailProviderError("POSTMARK_INVALID_RESPONSE", true);
    }

    if (parsedResponse.ErrorCode !== 0) {
      throw new EmailProviderError(
        `POSTMARK_ERROR_${parsedResponse.ErrorCode}`,
        false,
      );
    }

    return Object.freeze({
      providerMessageId: parsedResponse.MessageID,
    });
  }
}

export function createPostmarkEmailProvider(): PostmarkEmailProvider | null {
  if (!env.POSTMARK_SERVER_TOKEN || !env.POSTMARK_FROM_EMAIL) {
    return null;
  }

  return new PostmarkEmailProvider({
    fromEmail: env.POSTMARK_FROM_EMAIL,
    messageStream: env.POSTMARK_MESSAGE_STREAM,
    serverToken: env.POSTMARK_SERVER_TOKEN,
  });
}
