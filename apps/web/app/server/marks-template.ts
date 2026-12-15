"use server";

import { entryPath, type Offering, type RosterRow, type Rules } from "../staff/staff-api";
import { list } from "./express";
import { authorized, invalid, uuid } from "./action-support";

export async function getMarksTemplate(termId: string, offeringId: string, includeRoster: boolean) {
  return authorized("staff", "portal", async (api) => {
    const path = entryPath(uuid(termId)) + "/offerings/" + uuid(offeringId);
    const offering = await api.get<Offering>(path);
    if (!offering.assignments.subjectTeacher) invalid("The assigned subject teacher can prepare the marks template.");
    const rules = await api.get<Rules>(path + "/rules");
    const roster: { enrollmentId: string; student: RosterRow["student"]; revision: number }[] = [];
    if (includeRoster) {
      for (let page = 1; ; page++) {
        const reply = await list<RosterRow>(path + "/roster", page, 100);
        roster.push(...reply.data.map(({ enrollmentId, student, result }) => ({ enrollmentId, student, revision: result?.revision ?? 0 })));
        if (reply.meta.total > 5_000) invalid("This subject exceeds the 5,000-row spreadsheet limit.");
        if (roster.length >= reply.meta.total || reply.data.length === 0) break;
      }
    }
    return { assessment: rules.assessment, roster };
  });
}
