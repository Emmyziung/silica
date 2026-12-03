import type { ReactNode } from "react";
import Link from "next/link";
import type { PortalFailure } from "../server/portal-errors";
import type { Result } from "./staff-api";

export function StaffBrand() {
  return (
    <div className="staff-brand" aria-label="LMX staff portal">
      <span className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></span>
      <span className="brand-name">lmx</span><span className="staff-brand-separator" /><span>Staff portal</span>
    </div>
  );
}

export function Notice({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "error" | "success" }) {
  return <div className={`staff-notice staff-notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  const details = typeof error === "object" && error !== null ? error as Partial<PortalFailure> : undefined;
  return <Notice kind="error">
    {typeof details?.message === "string" ? details.message : "The action could not be completed."}
    {typeof details?.requestId === "string" && <small>Request ID: {details.requestId}</small>}
  </Notice>;
}

export function resultStatusLabel(result: Result | null) {
  return result ? {
    DRAFT: "Draft", SUBMITTED: result.classSignedOffAt ? "Signed off" : "Submitted",
    APPROVED: "Approved", PUBLISHED: "Published",
  }[result.status] : "Not started";
}

export function ResultStatus({ result }: { result: Result | null }) {
  return <span className={`staff-tag staff-tag-${result?.status.toLowerCase() ?? "empty"}`}>{resultStatusLabel(result)}</span>;
}

export function PageControls({ page, pageSize, total, pageHref }: { page: number; pageSize: number; total: number; pageHref: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) return null;
  return <div className="staff-pagination" aria-label="Pagination">
    {page > 1 && <Link prefetch={false} className="staff-button staff-button-secondary" href={pageHref(page - 1)}>Previous</Link>}
    <span>Page {page} of {pages}</span>
    {page < pages && <Link prefetch={false} className="staff-button staff-button-secondary" href={pageHref(page + 1)}>Next</Link>}
  </div>;
}
