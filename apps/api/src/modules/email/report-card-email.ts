import { z } from "zod";

const reportCardEmailModel = z.strictObject({
  schoolName: z.string().trim().min(1).max(160),
  portalUrl: z.url({ protocol: /^https?$/u }),
  updated: z.boolean(),
});

export function renderReportCardEmail(model: unknown) {
  const { schoolName, portalUrl, updated } = reportCardEmailModel.parse(model);
  const name = schoolName.replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  const message = updated ? "An updated report card is ready" : "A report card is ready";
  return {
    Subject: `${message} · ${name}`,
    TextBody: `${message} at ${name}. Sign in to Silica to view, print, or download it.\n\n${portalUrl}\n`,
  };
}
