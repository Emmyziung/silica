"use server";

import type { EmailProof } from "../lib/email-proof";
import { failure, field, invalid, uuid } from "./action-support";
import { actionConnection } from "./express";
import type { ActionResult } from "./portal-errors";

export async function registerSchool(fields: FormData): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection("public");
    const password = field(fields.get("password"), 128, "Password");
    if (password !== fields.get("confirm")) invalid("The passwords don’t match.");
    await api.write("schools/register", "POST", {
      school: { name: field(fields.get("name"), 160, "School name"), slug: field(fields.get("slug"), 63, "School address").trim(),
        timezone: field(fields.get("timezone"), 64, "Timezone").trim() },
      administrator: { email: field(fields.get("email"), 320, "Email").trim(), password },
    }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function verifySchoolEmail(proof: EmailProof): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection("public");
    await api.write("schools/verify-email", "POST", { flowId: uuid(proof.flowId), challengeId: uuid(proof.challengeId),
      flowToken: field(proof.flowToken, 43, "Verification token"), challengeSecret: field(proof.challengeSecret, 43, "Verification proof") }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function resendSchoolEmail(fields: FormData, kind: "verification" | "decision"): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection("public");
    if (kind !== "verification" && kind !== "decision") invalid("Choose which email to resend.");
    await api.write(`schools/resend-${kind}`, "POST", {
      schoolSlug: field(fields.get("slug"), 63, "School address").trim(), email: field(fields.get("email"), 320, "Email").trim(),
    }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function submitSchoolReopening(token: string, fields: FormData): Promise<ActionResult<void>> {
  try {
    const api = await actionConnection("public");
    await api.write("schools/request-reopening", "POST", {
      token: field(token, 43, "Review link"), note: field(fields.get("note"), 1000, "Reopening request").trim(),
    }, "preauth");
    api.commitCookies();
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}
