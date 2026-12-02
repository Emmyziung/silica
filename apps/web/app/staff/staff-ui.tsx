"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { StaffApiError } from "./staff-api";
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
  return <Notice kind="error">
    {error instanceof Error ? error.message : "The action could not be completed."}
    {error instanceof StaffApiError && error.requestId && <small>Request ID: {error.requestId}</small>}
  </Notice>;
}

type Resource<T> = { data: T; error?: never } | { data?: never; error: unknown };

export function useResource<T>(load: () => Promise<T>) {
  const [version, setVersion] = useState(0);
  const [value, setValue] = useState<{ load: typeof load; version: number; resource: Resource<T> }>();
  useEffect(() => {
    let active = true;
    void load().then(
      (data) => { if (active) setValue({ load, version, resource: { data } }); },
      (error: unknown) => { if (active) setValue({ load, version, resource: { error } }); },
    );
    return () => { active = false; };
  }, [load, version]);

  const current = value?.load === load ? value.resource : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: () => setVersion((previous) => previous + 1),
  };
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

export function PageControls({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) return null;
  return <div className="staff-pagination" aria-label="Pagination">
    <button className="staff-button staff-button-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button className="staff-button staff-button-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
  </div>;
}
