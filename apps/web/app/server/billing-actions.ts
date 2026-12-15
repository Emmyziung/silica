"use server";

import { revalidatePath } from "next/cache";
import { authorized, authorizedOperator, field, invalid, uuid } from "./action-support";
import type { BillingOrder } from "../billing/billing-view";

type Checkout = { orderId: string; checkoutUrl: string | null };

export async function purchaseCredits(intentId: string, quantity: number) {
  return authorized("staff", "admin", async (api) => {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) invalid("Enter a whole credit quantity.");
    return api.write<Checkout>("billing/orders", "POST", { intentId: uuid(intentId), quantity });
  });
}

export async function resumeCreditCheckout(orderId: string) {
  return authorized("staff", "admin", (api) => api.write<Checkout>(`billing/orders/${uuid(orderId)}/checkout`, "POST", {}));
}

export async function checkCreditPayment(orderId: string) {
  return authorized("staff", "admin", async (api) => {
    await api.write<BillingOrder>(`billing/orders/${uuid(orderId)}/check`, "POST", {});
    revalidatePath("/staff/billing");
    revalidatePath("/staff/billing/" + orderId);
    revalidatePath("/staff/credits");
    revalidatePath("/staff/setup");
  });
}

export async function verifyOperatorPayment(reference: string) {
  return authorizedOperator(async (api) => {
    await api.write(`billing/payments/${encodeURIComponent(field(reference, 80, "Payment reference"))}/check`, "POST", {});
    revalidatePath("/platform/billing");
  });
}

export async function updatePaymentRecovery(reference: string, decision: "REFUND_REVIEW" | "RESUME_RECOVERY", form: FormData) {
  return authorizedOperator(async (api) => {
    await api.write(`billing/payments/${encodeURIComponent(field(reference, 80, "Payment reference"))}/recovery`, "POST", {
      decision, reason: field(form.get("reason"), 1000, "Reason").trim(),
    });
    revalidatePath("/platform/billing");
  });
}
