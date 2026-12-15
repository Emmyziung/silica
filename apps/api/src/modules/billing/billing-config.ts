import { env } from "../../config/env.js";
import { createPaystackProvider, type PaymentProvider } from "./paystack.js";

export const creditPriceKobo = 90_000;
export const starterCollectionLimitKobo = 800_000_000;

export interface BillingConfiguration {
  provider: PaymentProvider;
  secretKey: string;
  signingSecrets: string[];
  checkoutPaused: boolean;
  starterAccount: boolean;
  sellerName: string;
  sellerAddress: string | null;
  sellerTaxId: string | null;
  taxRateBps: number;
}

export function billingConfiguration(): BillingConfiguration | null {
  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey || env.NODE_ENV === "test") return null;
  return {
    provider: createPaystackProvider(secretKey),
    secretKey,
    signingSecrets: env.PAYSTACK_WEBHOOK_SECRETS?.split(",") ?? [],
    checkoutPaused: env.PAYSTACK_CHECKOUT_PAUSED === "true",
    starterAccount: env.PAYSTACK_STARTER_ACCOUNT === "true",
    sellerName: env.BILLING_SELLER_NAME ?? "Silica",
    sellerAddress: env.BILLING_SELLER_ADDRESS ?? null,
    sellerTaxId: env.BILLING_SELLER_TAX_ID ?? null,
    taxRateBps: env.BILLING_TAX_RATE_BPS ?? 0,
  };
}
