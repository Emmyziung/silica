"use client";

import { updatePaymentRecovery, verifyOperatorPayment } from "../../server/billing-actions";
import { OperatorConfirmation } from "../operator-confirmation";

export function PaymentControls({ reference, refundReview, canHold }: {
  reference: string; refundReview: boolean; canHold: boolean;
}) {
  return <div className="staff-stack">
    <OperatorConfirmation label="Verify with Paystack" operation={() => verifyOperatorPayment(reference)} />
    {(canHold || refundReview) && <details>
      <summary>{refundReview ? "Resume credit recovery" : "Record exceptional refund review"}</summary>
      <OperatorConfirmation label={refundReview ? "Resume recovery" : "Hold for refund review"}
        operation={(form) => updatePaymentRecovery(reference, refundReview ? "RESUME_RECOVERY" : "REFUND_REVIEW", form)}>
        <label>{refundReview ? "Reason to resume" : "Why the purchased credits cannot be delivered"}
          <textarea name="reason" minLength={4} maxLength={1000} required /></label>
      </OperatorConfirmation>
      {refundReview && <p>Review the verified payment in the <a href="https://dashboard.paystack.com/" target="_blank" rel="noreferrer">Paystack Dashboard</a> before deciding whether to issue a refund there.</p>}
    </details>}
  </div>;
}
