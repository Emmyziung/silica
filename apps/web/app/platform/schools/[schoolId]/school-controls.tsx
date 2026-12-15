"use client";

import { updateOperatorSchool } from "../../../server/operator-school-actions";
import { OperatorConfirmation } from "../../operator-confirmation";
import type { OperatorSchoolDetail } from "../../platform-data";

export function OperatorSchoolControls({ school }: { school: OperatorSchoolDetail }) {
  const rejection = school.rejection;
  if (school.status === "PENDING_PLATFORM_APPROVAL") return <section className="staff-panel staff-stack">
    <h2>Review application</h2>
    <OperatorConfirmation label="Approve school" operation={(fields) => updateOperatorSchool(school.id, "approve", fields)} />
    <OperatorConfirmation label="Reject application" operation={(fields) => updateOperatorSchool(school.id, "reject", fields)}>
      <label>Reason to share with the applicant<span>This reason will be sent by email.</span>
        <input name="reason" required maxLength={1000} />
      </label>
    </OperatorConfirmation>
  </section>;
  if (school.status === "REJECTED" && rejection?.requestedAt && !rejection.resolvedAt) return <section className="staff-panel staff-stack">
    <h2>Reopening request</h2>
    <p>{rejection.requestNote}</p>
    <OperatorConfirmation label="Reopen application" operation={(fields) => updateOperatorSchool(school.id, "reopen", fields)}>
      <input type="hidden" name="requestId" value={rejection.id} />
    </OperatorConfirmation>
    <OperatorConfirmation label="Close reopening request" operation={(fields) => updateOperatorSchool(school.id, "close-request", fields)}>
      <input type="hidden" name="requestId" value={rejection.id} />
    </OperatorConfirmation>
  </section>;
  if (school.status !== "ACTIVE" && school.status !== "SUSPENDED") return null;
  const active = school.status === "ACTIVE";
  return <section className="staff-panel staff-stack">
    <h2>School access</h2>
    <p>{active ? "Suspension signs everyone out and pauses school access." : "Reactivation lets the school’s users sign in again."}</p>
    <OperatorConfirmation label={active ? "Suspend school" : "Reactivate school"}
      operation={(fields) => updateOperatorSchool(school.id, active ? "suspend" : "reactivate", fields)}>
      <label><input type="checkbox" required />{active ? "Confirm suspension" : "Confirm reactivation"}</label>
    </OperatorConfirmation>
  </section>;
}
