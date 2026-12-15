import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type BillingMode = "test" | "live";
export interface CheckoutInput {
  reference: string;
  email: string;
  amount: number;
  callbackUrl: string;
}

const chargeSchema = z.object({
  reference: z.string().min(1).max(128),
  domain: z.enum(["test", "live"]),
  status: z.string().min(1).max(32),
  currency: z.string().length(3),
  amount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  paid_at: z.iso.datetime({ offset: true }).nullish(),
});

export type VerifiedCharge = z.infer<typeof chargeSchema>;

export interface PaymentProvider {
  readonly mode: BillingMode;
  initialize(input: CheckoutInput): Promise<string>;
  verify(reference: string): Promise<VerifiedCharge | null>;
}

const checkoutSchema = z.object({ reference: z.string(), authorization_url: z.url() });
export function isPaystackCheckoutUrl(value: string): boolean {
  const url = URL.parse(value);
  return url?.origin === "https://checkout.paystack.com" && !url.username && !url.password &&
    /^\/[a-zA-Z0-9_-]+$/u.test(url.pathname) && !url.search && !url.hash;
}

export class PaymentProviderError extends Error {
  override readonly name = "PaymentProviderError";

  constructor() {
    super("The payment provider could not confirm this request.");
  }
}

export function createPaystackProvider(secretKey: string, fetcher: typeof fetch = fetch): PaymentProvider {
  async function request<T>(path: string, schema: z.ZodType<T>, payload?: object): Promise<T | null> {
    try {
      const response = await fetcher(new URL(path, "https://api.paystack.co"), {
        method: payload ? "POST" : "GET",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 404 && !payload) return null;
      if (response.status === 400 && !payload) {
        const failure = z.object({ message: z.string() }).safeParse(await response.json());
        if (failure.success && failure.data.message.trim().toLowerCase() === "transaction reference not found") return null;
        throw new PaymentProviderError();
      }
      if (!response.ok) throw new PaymentProviderError();
      return z.object({ status: z.literal(true), data: schema }).parse(await response.json()).data;
    } catch {
      throw new PaymentProviderError();
    }
  }

  return {
    mode: secretKey.startsWith("sk_live_") ? "live" : "test",
    async initialize({ email, amount, reference, callbackUrl }) {
      const checkout = await request("/transaction/initialize", checkoutSchema, {
        email, amount: String(amount), reference, currency: "NGN", callback_url: callbackUrl,
        channels: ["card", "bank_transfer"],
      });
      if (!checkout || checkout.reference !== reference || !isPaystackCheckoutUrl(checkout.authorization_url)) {
        throw new PaymentProviderError();
      }
      return checkout.authorization_url;
    },
    verify(reference) {
      return request("/transaction/verify/" + encodeURIComponent(reference), chargeSchema);
    },
  };
}

export function verifyPaystackSignature(
  body: Buffer, headers: { modern?: string; legacy?: string }, keys: { secretKey: string; signingSecrets: string[] },
  now = Date.now(),
): boolean {
  const matches = (expected: Buffer, value: string) =>
    /^[0-9a-f]{128}$/u.test(value) && timingSafeEqual(expected, Buffer.from(value, "hex"));
  if (headers.modern !== undefined) {
    const fields = headers.modern.split(",").map((field) => field.trim());
    const timestamps = fields.filter((field) => field.startsWith("t="));
    const timestamp = timestamps[0]?.slice(2) ?? "";
    if (timestamps.length !== 1 || !/^\d{1,12}$/u.test(timestamp) || Math.abs(now / 1_000 - Number(timestamp)) > 300) return false;
    const signatures = fields.flatMap((field) => {
      const match = /^v1=whk_[a-zA-Z0-9]+:([0-9a-f]{128})$/u.exec(field);
      return match?.[1] ? [match[1]] : [];
    });
    return keys.signingSecrets.some((secret) => {
      const hash = createHmac("sha512", secret).update(timestamp + ".").update(body).digest();
      return signatures.some((signature) => matches(hash, signature));
    });
  }
  return keys.signingSecrets.length === 0 && headers.legacy !== undefined &&
    matches(createHmac("sha512", keys.secretKey).update(body).digest(), headers.legacy);
}
