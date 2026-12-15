"use client";

import { recordOperatorCreditGrant } from "../../../../server/operator-school-actions";
import { OperatorConfirmation } from "../../../operator-confirmation";

export function CreditGrant({ schoolId, termId }: { schoolId: string; termId: string }) {
  return <OperatorConfirmation label="Record grant" operation={(fields) => recordOperatorCreditGrant(schoolId, termId, fields)}>
    <label>Credits to grant<input name="quantity" type="number" min={1} max={1_000_000} step={1} required /></label>
    <label>Grant reference<input name="reference" maxLength={128} required /></label>
    <label><input type="checkbox" required />Confirm the school, term, quantity and reference</label>
  </OperatorConfirmation>;
}
