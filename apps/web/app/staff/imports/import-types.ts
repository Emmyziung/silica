export type ImportTarget = { kind: "MARKS"; termId: string; offeringId: string } | { kind: "STUDENTS"; termId: string };
export type ImportRow = { number: number; input: object };
export type ImportIssue = { number: number; message: string };
export type ImportPreview = { number: number; error: { code: string; message: string } | null };
export type ImportStatus = "STAGING" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED" | "EXPIRED";
export type ImportJob = {
  id: string; kind: ImportTarget["kind"]; termId: string; offeringId: string | null; status: ImportStatus;
  expectedRows: number; stagedRows: number; savedRows: number; rejectedRows: number; errorCode: string | null;
  expiresAt: string | null; createdAt: string; updatedAt: string;
};
export type ImportJobDetail = ImportJob & {
  errors: { number: number; errorCode: string | null; errorMessage: string | null }[];
  errorTotal: number;
};

export const importPage = "/staff/jobs";
export const importApi = "academic/imports";

export const importName = { MARKS: "Marks import", STUDENTS: "Student import" } as const;
export const importStatusName: Record<ImportStatus, string> = {
  STAGING: "Waiting for rows", QUEUED: "Queued", RUNNING: "Importing", COMPLETED: "Complete",
  FAILED: "Needs attention", CANCELLED: "Cancelled", EXPIRED: "Expired",
};
