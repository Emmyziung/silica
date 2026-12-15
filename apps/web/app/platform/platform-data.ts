export const schoolStatusLabels = {
  PENDING_EMAIL_VERIFICATION: "Awaiting email verification",
  PENDING_PLATFORM_APPROVAL: "Pending review",
  REJECTED: "Rejected",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
} as const;

export type SchoolStatus = keyof typeof schoolStatusLabels;
export type OperatorSchool = { id: string; name: string; slug: string; status: SchoolStatus; timezone: string; createdAt: string;
  initialAdministrator: { email: string; status: string; emailVerifiedAt: string | null } | null };
export type OperatorSchoolDetail = OperatorSchool & { rejection: {
  id: string; reason: string; createdAt: string; requestedAt: string | null; requestNote: string | null; resolvedAt: string | null;
} | null };
export type OperatorEvent = { id: string; eventType: string; outcome: string; createdAt: string;
  actorUser: { email: string; role: string } | null };

export function displayDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
}
