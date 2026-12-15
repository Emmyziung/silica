"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatKobo } from "../../../billing/billing-view";
import { purchaseCredits, resumeCreditCheckout } from "../../../server/billing-actions";
import { actionData } from "../../../server/portal-errors";
import { ErrorNotice } from "../../staff-ui";

export function BillingCheckout({ purchase, orderId }: {
  purchase?: { intentId: string; unitPriceKobo: number; maximumQuantity: number };
  orderId?: string;
}) {
  const router = useRouter();
  const [quantity, setQuantity] = useState("1");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<unknown>();
  const count = Number(quantity);
  const valid = Number.isInteger(count) && count > 0 && count <= (purchase?.maximumQuantity ?? 0);

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setProblem(undefined);
    setPending(true);
    try {
      const result = purchase ? await purchaseCredits(purchase.intentId, count) : await resumeCreditCheckout(orderId ?? "");
      const { orderId: id, checkoutUrl } = actionData(result);
      if (checkoutUrl) {
        if (new URL(checkoutUrl).origin !== "https://checkout.paystack.com") throw new Error("The Paystack checkout address is invalid.");
        window.location.assign(checkoutUrl);
        return;
      }
      router.push("/staff/billing/" + id);
      if (id === orderId) router.refresh();
    } catch (error) {
      setProblem(error);
    } finally {
      setPending(false);
    }
  }

  return <form className="staff-stack" method="post" onSubmit={(event) => void checkout(event)}>
    <ErrorNotice error={problem} />
    {purchase && <>
      <label>Credits to buy<input type="number" min="1" max={purchase.maximumQuantity} step="1"
        value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
      <p>{formatKobo(purchase.unitPriceKobo)} per credit{valid && <> · Total <strong>{formatKobo(count * purchase.unitPriceKobo)}</strong></>}</p>
    </>}
    <button type="submit" className="staff-button" disabled={pending || Boolean(purchase && !valid)}>
      {pending ? "Opening checkout…" : purchase ? "Pay with Paystack" : "Continue to Paystack"}
    </button>
  </form>;
}
