export type PaymentStatus = "INITIALIZING" | "PENDING" | "FAILED" | "SUCCEEDED" | "REVIEW" | "REVERSED";
export type BillingPayment = {
  reference: string;
  status: PaymentStatus;
  paidAt: string | null;
  reviewReason: string | null;
  decision: string | null;
  refundStatus: string | null;
  refundReportedAt: string | null;
  refundedKobo: number | null;
  disputeStatus: string | null;
};
export type BillingOrder = {
  id: string;
  mode: "live" | "test";
  schoolName: string;
  sellerName: string;
  sellerAddress: string | null;
  sellerTaxId: string | null;
  quantity: number;
  currency: string;
  unitPriceKobo: number;
  totalKobo: number;
  taxRateBps: number;
  taxKobo: number;
  createdAt: string;
  creditedAt: string | null;
  status: PaymentStatus | "CREDITED";
  checkoutAvailable: boolean;
  payments: BillingPayment[];
  receipt: { reference: string; paidAt: string } | null;
};

export type BillingSettings = { mode: "live" | "test"; checkoutEnabled: boolean; unitPriceKobo: number; maximumQuantity: number };

export const paymentLabels: Record<BillingOrder["status"], string> = {
  INITIALIZING: "Preparing checkout", PENDING: "Awaiting payment", FAILED: "Payment unsuccessful", SUCCEEDED: "Paid",
  REVIEW: "Needs review", REVERSED: "Reversed by Paystack", CREDITED: "Credits added",
};

export const reviewLabels: Record<string, string> = {
  PROVIDER_DISPUTE: "Paystack dispute", PROVIDER_REFUND: "Paystack reported a refund", PROVIDER_REVERSAL: "Paystack reversed the payment",
  PAYMENT_IDENTITY_MISMATCH: "Paystack returned a different payment reference or environment",
  PAYMENT_AMOUNT_MISMATCH: "Paystack returned different payment details",
  DUPLICATE_PAYMENT: "An additional payment arrived for this purchase",
  SCHOOL_UNAVAILABLE: "The school account is unavailable for credit delivery",
  PAYMENT_UNCONFIRMED: "Paystack has not confirmed the payment",
  PROVIDER_REVIEW: "A provider or operator review is open",
};

const money = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });
const calendar = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });
export const formatKobo = (amount: number) => money.format(amount / 100);
export const billingDate = (date: string) => calendar.format(new Date(date));
