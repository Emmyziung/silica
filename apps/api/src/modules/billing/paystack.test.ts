import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createPaystackProvider, verifyPaystackSignature } from "./paystack.js";

describe("Paystack adapter", () => {
  it("accepts the hosted checkout and discards provider card data during verification", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: true, data: { reference: "reference", authorization_url: "https://checkout.paystack.com/code" } }))
      .mockResolvedValueOnce(Response.json({ status: true, data: { reference: "reference", domain: "test", amount: 90_000,
        status: "success", currency: "NGN", authorization: { authorization_code: "secret-card-data" } } }));
    const provider = createPaystackProvider("sk_test_fixture", fetcher);
    await expect(provider.initialize({ reference: "reference", amount: 90_000, email: "school@example.test",
      callbackUrl: "https://school.silica.example/staff/billing/id" })).resolves.toBe("https://checkout.paystack.com/code");
    expect(fetcher.mock.calls[0]?.[0]).toEqual(new URL("https://api.paystack.co/transaction/initialize"));
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({ currency: "NGN", amount: "90000", channels: ["card", "bank_transfer"] });
    await expect(provider.verify("reference")).resolves.toEqual({ reference: "reference", domain: "test", amount: 90_000, status: "success", currency: "NGN" });
  });

  it("rejects foreign checkout domains and avoids leaking provider errors", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: true, data: { reference: "reference", authorization_url: "https://checkout.paystack.com.example.test/code" } }))
      .mockRejectedValueOnce(new Error("sk_test_private"));
    const provider = createPaystackProvider("sk_test_fixture", fetcher);
    await expect(provider.initialize({ reference: "reference", amount: 90_000, email: "school@example.test",
      callbackUrl: "https://school.silica.example/staff/billing/id" })).rejects.toThrow("The payment provider could not confirm this request.");
    await expect(provider.verify("reference")).rejects.toThrow("The payment provider could not confirm this request.");
  });

  it("checks raw bytes, freshness, rotated signatures, and legacy downgrade attempts", () => {
    const body = Buffer.from('{"event": "charge.success"}');
    const timestamp = 1_795_000_000;
    const keys = { secretKey: "sk_test_fixture", signingSecrets: ["whsec_new", "whsec_previous"] };
    const modern = `t=${timestamp},v1=whk_old:${createHmac("sha512", "whsec_previous").update(timestamp + ".").update(body).digest("hex")}`;
    const legacy = createHmac("sha512", keys.secretKey).update(body).digest("hex");
    expect(verifyPaystackSignature(body, { modern }, keys, timestamp * 1000)).toBe(true);
    expect(verifyPaystackSignature(body, { modern }, keys, (timestamp + 301) * 1000)).toBe(false);
    expect(verifyPaystackSignature(Buffer.from('{"event":"charge.success"}'), { modern }, keys, timestamp * 1000)).toBe(false);
    expect(verifyPaystackSignature(body, { legacy }, keys, timestamp * 1000)).toBe(false);
    expect(verifyPaystackSignature(body, { legacy, modern: "invalid" }, { ...keys, signingSecrets: [] })).toBe(false);
    expect(verifyPaystackSignature(body, { legacy }, { ...keys, signingSecrets: [] })).toBe(true);
  });
});
