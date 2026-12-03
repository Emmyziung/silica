import "server-only";

import { all } from "../../server/express";
import { entryPath } from "../staff-api";
import type { ClassSubject, RosterRow } from "../staff-api";

export async function excludedEnrollments(termId: string, offerings: ClassSubject[]) {
  const exclusions = await Promise.all(offerings.filter(({ optional }) => optional).map(async ({ id }) => {
    const rows = await all<Pick<RosterRow, "enrollmentId">>(`${entryPath(termId)}/offerings/${id}/roster?participation=excluded`);
    return [id, new Set(rows.map(({ enrollmentId }) => enrollmentId))] as const;
  }));
  return new Map(exclusions);
}
