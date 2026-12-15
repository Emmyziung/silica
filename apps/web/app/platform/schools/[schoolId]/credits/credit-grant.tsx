"use client";

import { recordOperatorCreditGrant } from "../../../../server/operator-school-actions";
import { OperatorConfirmation } from "../../../operator-confirmation";

export function CreditGrant({ schoolId }: { schoolId: string }) {
  return <OperatorConfirmation label="Record grant" operation={(fields) => recordOperatorCreditGrant(schoolId, fields)}>
    <p>For Paystack payments, verify the payment in Billing reconciliation.</p>
    <label>Credits to grant<input name="quantity" type="number" min={1} max={1_000_000} step={1} required /></label>
    <label>Grant reference<input name="reference" maxLength={128} required /></label>
    <label>Reason<textarea name="reason" minLength={4} maxLength={1000} required /></label>
    <label><input type="checkbox" required />Confirm the school, quantity and reference</label>
  </OperatorConfirmation>;
}
