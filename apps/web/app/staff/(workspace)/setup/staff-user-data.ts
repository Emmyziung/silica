export type StaffRole = "SCHOOL_ADMIN" | "TEACHER";
export type StaffStatus = "INVITED" | "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED";
export type StaffUser = {
  id: string;
  email: string;
  username: string | null;
  role: StaffRole;
  status: StaffStatus;
  createdAt: string;
  lastLoginAt: string | null;
  academicStaff: { id: string; displayName: string } | null;
};
export type StaffAccountAction =
  | { kind: "invite"; role: StaffRole; email: string; displayName: string }
  | { kind: "role"; userId: string; role: StaffRole; displayName: string }
  | { kind: "resend" | "suspend"; userId: string };

export const roleName: Record<StaffRole, string> = {
  SCHOOL_ADMIN: "School administrator",
  TEACHER: "Teacher",
};

export const statusName: Record<StaffStatus, string> = {
  ACTIVE: "Active",
  INVITED: "Invitation pending",
  PENDING_VERIFICATION: "MFA setup pending",
  SUSPENDED: "Suspended",
};

export type StaffPasskeyResponse = {
  id: string;
  rawId: string;
  type: "public-key";
  authenticatorAttachment?: "cross-platform" | "platform";
  clientExtensionResults: AuthenticationExtensionsClientOutputs;
  response: { authenticatorData: string; clientDataJSON: string; signature: string; userHandle: string | null };
};
