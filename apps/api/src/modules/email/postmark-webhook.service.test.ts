import { describe, expect, it, vi } from "vitest";

import { PostmarkWebhookService } from "./postmark-webhook.service.js";

const NOW = new Date("2026-08-29T16:00:00.000Z");
const OUTBOX_ID = "b564875d-d9d0-4426-a496-6a90eed5e092";

describe("Postmark webhook service", () => {
  it("produces a stable fingerprint so exact retries are idempotent", async () => {
    const record = vi
      .fn()
      .mockResolvedValueOnce({ duplicate: false, rejected: false })
      .mockResolvedValueOnce({ duplicate: true, rejected: false });
    const service = new PostmarkWebhookService({
      now: () => NOW,
      repository: { record },
    });
    const firstPayload = {
      RecordType: "Delivery",
      MessageID: "provider-message-id",
      Metadata: { kind: "ACCOUNT_ACTIVATION", outboxId: OUTBOX_ID },
      DeliveredAt: "2026-08-29T15:59:00Z",
    };
    const reorderedPayload = {
      DeliveredAt: "2026-08-29T15:59:00Z",
      Metadata: { outboxId: OUTBOX_ID, kind: "ACCOUNT_ACTIVATION" },
      MessageID: "provider-message-id",
      RecordType: "Delivery",
    };

    await expect(service.process(firstPayload)).resolves.toEqual({
      duplicate: false,
    });
    await expect(service.process(reorderedPayload)).resolves.toEqual({
      duplicate: true,
    });
    expect(record.mock.calls[0]?.[0].eventFingerprint).toEqual(
      record.mock.calls[1]?.[0].eventFingerprint,
    );
  });

  it("rejects unsupported tracking events and malformed message IDs", async () => {
    const service = new PostmarkWebhookService({
      now: () => NOW,
      repository: { record: vi.fn() },
    });

    await expect(
      service.process({ RecordType: "Open", MessageID: "message" }),
    ).rejects.toThrow();
    await expect(
      service.process({ RecordType: "Delivery", MessageID: "" }),
    ).rejects.toThrow();
  });
});
