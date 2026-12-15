import { describe, expect, it, vi } from "vitest";

import { EmailProviderError } from "./email-provider.errors.js";
import { PostmarkEmailProvider } from "./postmark-email.provider.js";

const message = {
  outboxId: "e3ae4012-455c-40ed-993a-cdb5467a69f7",
  kind: "SCHOOL_EMAIL_VERIFICATION",
  recipientEmail: "admin@example.test",
  templateAlias: "school-email-verification",
  templateModel: {
    verificationUrl: "https://app.example.test/verify#flow_token=secret",
  },
};

function providerWith(fetchImplementation: typeof fetch): PostmarkEmailProvider {
  return new PostmarkEmailProvider({
    fetchImplementation,
    fromEmail: "auth@example.test",
    messageStream: "outbound",
    serverToken: "server-token-that-must-stay-secret",
  });
}

describe("Postmark email provider", () => {
  it("uses the fixed template endpoint with tracking disabled and safe metadata", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ ErrorCode: 0, MessageID: "provider-message-id" }),
        { status: 200 },
      ),
    );
    const provider = providerWith(fetchImplementation);

    await expect(provider.sendTemplate(message)).resolves.toEqual({
      providerMessageId: "provider-message-id",
    });

    expect(fetchImplementation).toHaveBeenCalledOnce();
    const [url, request] = fetchImplementation.mock.calls[0] ?? [];
    const body = JSON.parse(String(request?.body)) as Record<string, unknown>;

    expect(url).toBe("https://api.postmarkapp.com/email/withTemplate");
    expect(request?.redirect).toBe("error");
    expect(body).toMatchObject({
      TrackOpens: false,
      TrackLinks: "None",
    });
    expect(body.Metadata).toEqual({
      outboxId: message.outboxId,
      kind: message.kind,
    });
    expect(JSON.stringify(body.TemplateModel)).toContain("flow_token=secret");
  });

  it("sends the application-owned report card wording and preserves Postmark suppression", async () => {
    const fetchImplementation = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ErrorCode: 0, MessageID: "report-notice-id" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ErrorCode: 406, Message: "Inactive recipient" }), { status: 422 }));
    const provider = providerWith(fetchImplementation);
    const report = { ...message, kind: "REPORT_CARD_ISSUED", templateAlias: "report-card-issued",
      templateModel: { updated: true, schoolName: "Example School", portalUrl: "https://example-school.example.test/student" } };
    await expect(provider.sendTemplate(report)).resolves.toEqual({ providerMessageId: "report-notice-id" });
    const [url, request] = fetchImplementation.mock.calls[0] ?? [];
    const body = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(url).toBe("https://api.postmarkapp.com/email");
    expect(body).toEqual({
      From: "auth@example.test", To: message.recipientEmail, MessageStream: "outbound",
      TrackOpens: false, TrackLinks: "None",
      Metadata: { outboxId: message.outboxId, kind: "REPORT_CARD_ISSUED" },
      Subject: "An updated report card is ready · Example School",
      TextBody: expect.stringContaining(report.templateModel.portalUrl),
    });
    await expect(provider.sendTemplate(report)).rejects.toMatchObject({ code: "POSTMARK_ERROR_406", retryable: false });
  });

  it("classifies throttling as retryable and bad requests as permanent", async () => {
    const throttled = providerWith(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("rate limited", { status: 429 }),
      ),
    );
    const rejected = providerWith(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("invalid template", { status: 422 }),
      ),
    );

    await expect(throttled.sendTemplate(message)).rejects.toMatchObject({
      code: "POSTMARK_HTTP_429",
      retryable: true,
    } satisfies Partial<EmailProviderError>);
    await expect(rejected.sendTemplate(message)).rejects.toMatchObject({
      code: "POSTMARK_HTTP_422",
      retryable: false,
    } satisfies Partial<EmailProviderError>);
  });

  it("rejects malformed successful responses", async () => {
    const provider = providerWith(
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response("not-json", { status: 200 }),
      ),
    );

    await expect(provider.sendTemplate(message)).rejects.toMatchObject({
      code: "POSTMARK_INVALID_RESPONSE",
      retryable: true,
    });
  });
});
