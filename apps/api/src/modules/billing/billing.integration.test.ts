import { createHmac, randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { database, managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import { verifyRuntimeDatabaseAccess } from "../../infrastructure/database/runtime-access.js";
import { withTenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { client, issueSession, schoolFixture } from "../academic/results/academic-result-workflow.fixture.js";
import type { BillingConfiguration } from "./billing-config.js";
import { processBillingWork } from "./billing-webhooks.js";
import type { CheckoutInput, VerifiedCharge } from "./paystack.js";

async function billingFixture() {
  const charges = new Map<string, VerifiedCharge>();
  const initialize = vi.fn(async ({ reference }: CheckoutInput) => "https://checkout.paystack.com/" + reference);
  const configuration: BillingConfiguration = {
    provider: { mode: "test", initialize, verify: async (reference) => charges.get(reference) ?? null },
    secretKey: "sk_test_synthetic", signingSecrets: [], starterAccount: true, checkoutPaused: false,
    sellerName: "Silica Test", sellerAddress: "Test address", sellerTaxId: null, taxRateBps: 0,
  };
  const school = await schoolFixture();
  const otherSchool = await schoolFixture();
  const member = await issueSession({ schoolId: school.id, role: "SCHOOL_ADMIN", email: "payer@example.test" });
  const foreign = await issueSession({ schoolId: otherSchool.id, role: "SCHOOL_ADMIN", email: "other@example.test" });
  const teacher = await issueSession({ schoolId: school.id, role: "TEACHER", email: "teacher@example.test" });
  const operator = await issueSession({ schoolId: null, role: "PLATFORM_ADMIN", email: school.slug + "@example.test" }, true);
  const admin = client(member.issued, school.slug, "billing", { billing: configuration });
  const platform = client(operator.issued, undefined, "platform", { billing: configuration });
  const postWebhook = (event: object, valid = true) => {
    const body = JSON.stringify(event);
    const digest = createHmac("sha512", configuration.secretKey).update(body).digest("hex");
    return request(createApp({ billing: configuration })).post("/api/v1/webhooks/paystack")
      .set("Content-Type", "application/json").set("X-Paystack-Signature", valid ? digest : "0".repeat(128)).send(body);
  };
  async function purchase(quantity: number) {
    const response = await admin("post", "/orders").send({ quantity, intentId: randomUUID() }).expect(200);
    const orderId: string = response.body.data.orderId;
    const reference = new URL(response.body.data.checkoutUrl).pathname.slice(1);
    return { orderId, reference };
  }
  const balance = () => client(member.issued, school.slug)("get", "/credits").expect(200);
  const pay = (reference: string, amount: number, overrides: Partial<VerifiedCharge> = {}) =>
    charges.set(reference, { reference, domain: "test", status: "success", currency: "NGN", amount,
      paid_at: new Date().toISOString(), ...overrides });
  return { school, otherSchool, admin, platform, operator, foreign, teacher, initialize, configuration, purchase, pay, balance, postWebhook };
}

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("Paystack credits and recovery", () => {
  afterAll(disconnectDatabase);

  it("scopes purchase and receipt access, rejects forged or mismatched payments, and grants exactly once", async () => {
    await verifyRuntimeDatabaseAccess(database, managementDatabase);
    const fixture = await billingFixture();
    const { admin, school, otherSchool, foreign, teacher, initialize, configuration, balance, postWebhook, pay, platform } = fixture;
    const input = { intentId: randomUUID(), quantity: 3 };
    await admin("post", "/orders", false).send(input).expect(403);
    await client(teacher.issued, school.slug, "billing", { billing: configuration })
      ("post", "/orders").send(input).expect(403);
    const [first, second] = await Promise.all([admin("post", "/orders").send(input), admin("post", "/orders").send(input)]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const orderId: string = first.body.data.orderId;
    expect(second.body.data.orderId).toBe(orderId);
    expect(initialize).toHaveBeenCalledOnce();
    const reference = initialize.mock.calls[0]![0].reference;
    expect(initialize.mock.calls[0]![0]).toMatchObject({ amount: 270_000, callbackUrl: `http://${school.slug}.localhost:3000/staff/billing/${orderId}` });
    await platform("post", `/schools/${school.id}/credit-grants`).send({ paymentReference: reference, quantity: 3 }).expect(400);
    await admin("post", "/orders").send({ ...input, quantity: 4 }).expect(409);
    const path = "/orders/" + orderId;
    await client(foreign.issued, otherSchool.slug, "billing", { billing: configuration })("get", path).expect(404);
    expect(await withTenantTransaction(otherSchool.id, (db) => db.billingOrder.findMany({ where: { id: orderId } }))).toEqual([]);
    const live = client(foreign.issued, otherSchool.slug, "billing",
      { billing: { ...configuration, provider: { ...configuration.provider, mode: "live" } } });
    await live("post", "/orders").send({ quantity: 1, intentId: randomUUID() }).expect(409);

    const event = { event: "charge.success", data: { reference, amount: 270_000, authorization: { card_type: "synthetic" } } };
    await postWebhook(event, false).expect(401);
    expect((await balance()).body.data.available).toBe(0);
    pay(reference, 270_000, { domain: "live" });
    expect((await admin("post", path + "/check").send({}).expect(200)).body.data.status).toBe("REVIEW");
    pay(reference, 27_000);
    expect((await admin("post", path + "/check").send({}).expect(200)).body.data.payments[0].reviewReason).toBe("PAYMENT_AMOUNT_MISMATCH");
    expect((await balance()).body.data.available).toBe(0);
    pay(reference, 270_000);
    await postWebhook(event).expect(200);
    await postWebhook(event).expect(200);
    const worker = processBillingWork(configuration);
    await admin("post", path + "/check").send({}).expect(200);
    await worker;
    expect((await admin("get", path).expect(200)).body.data).toMatchObject({ status: "CREDITED", quantity: 3, receipt: { reference } });
    expect((await balance()).body.data.available).toBe(3);
    const queue = (await platform("get", `/billing/payments?schoolId=${school.id}&reference=${reference}`).expect(200)).body;
    expect(queue.data).toMatchObject([{ reference, schoolId: school.id, status: "SUCCEEDED", amountReceived: 270_000 }]);
    expect(queue.meta).toMatchObject({ mode: "test", collectionLimitKobo: 800_000_000 });
    expect(await managementDatabase.billingWebhookEvent.count({ where: { reference } })).toBe(1);
    expect(await withTenantTransaction(school.id, (db) => db.securityEvent.count({ where: { eventType: "billing.credit_fulfilled" } }))).toBe(1);
  }, 40_000);

  it("recovers paid credits, holds duplicate money for manual review, and records provider outcomes without deducting credits", async () => {
    const { school, admin, configuration, balance, platform, operator, purchase, pay, postWebhook } = await billingFixture();
    const { orderId, reference } = await purchase(2);
    const path = "/orders/" + orderId;
    const payment = "/billing/payments/" + reference;
    pay(reference, 180_000, { status: "failed", paid_at: null });
    await admin("post", path + "/check").send({}).expect(200);
    await platform("post", payment + "/recovery").send({ decision: "REFUND_REVIEW", reason: "There was no confirmed payment" }).expect(409);

    const retry = await admin("post", path + "/checkout").send({}).expect(200);
    const retryReference = new URL(retry.body.data.checkoutUrl).pathname.slice(1);
    expect(retryReference).not.toBe(reference);
    pay(retryReference, 180_000);
    await managementDatabase.school.update({ where: { id: school.id }, data: { status: "SUSPENDED" } });
    await platform("post", `/billing/payments/${retryReference}/check`).send({}).expect(200);
    expect((await managementDatabase.billingAttempt.findUnique({ where: { reference: retryReference } }))?.reviewReason).toBe("SCHOOL_UNAVAILABLE");
    await managementDatabase.school.update({ where: { id: school.id }, data: { status: "ACTIVE" } });
    expect((await balance()).body.data.available).toBe(0);
    await platform("post", `/billing/payments/${retryReference}/check`).send({}).expect(200);
    expect((await balance()).body.data.available).toBe(2);

    pay(reference, 180_000);
    await platform("post", payment + "/check").send({}).expect(200);
    expect((await managementDatabase.billingAttempt.findUnique({ where: { reference } }))?.reviewReason).toBe("DUPLICATE_PAYMENT");
    const hold = { decision: "REFUND_REVIEW", reason: "Two payments arrived for one purchase" };
    await client(operator.alternate!, undefined, "platform", { billing: configuration })
      ("post", payment + "/recovery").send(hold).expect(403);
    await platform("post", payment + "/recovery").send(hold).expect(200);
    await postWebhook({ event: "refund.processed", data: { transaction_reference: reference, amount: 180_000 } }).expect(200);
    await processBillingWork(configuration);
    await postWebhook({ event: "charge.dispute.create", data: { transaction: { reference: retryReference } } }).expect(200);
    await processBillingWork(configuration);
    pay(retryReference, 180_000, { status: "reversed" });
    await platform("post", `/billing/payments/${retryReference}/check`).send({}).expect(200);
    const detail = (await admin("get", path).expect(200)).body.data;
    expect(detail).toMatchObject({ status: "CREDITED", receipt: { reference: retryReference } });
    expect(detail.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ reference, refundStatus: "PROCESSED", refundedKobo: 180_000 }),
      expect.objectContaining({ reference: retryReference, disputeStatus: "OPEN", status: "REVERSED" }),
    ]));
    expect((await balance()).body.data.available).toBe(2);
  }, 40_000);
});
