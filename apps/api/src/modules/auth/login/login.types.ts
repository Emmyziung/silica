import type {
  UserRole,
  UserStatus,
} from "../../../generated/prisma/enums.js";
import type { IssuedAuthenticationFlow } from "../flows/authentication-flow.service.js";
import type { IssuedSession } from "../sessions/session.types.js";

export interface LoginCredential {
  userId: string;
  schoolId: string | null;
  role: UserRole;
  status: UserStatus;
  passwordHash: string | null;
  passwordChangedAt: Date | null;
}

export interface LockedLoginAccount extends LoginCredential {
  passkeyCount: number;
  hasConfirmedTotp: boolean;
  unusedRecoveryCodeCount: number;
}

export type LoginResult =
  | {
      status: "AUTHENTICATED";
      session: IssuedSession;
    }
  | {
      status: "PRE_AUTHENTICATION_REQUIRED";
      next: "MFA" | "MFA_ENROLLMENT";
      flow: IssuedAuthenticationFlow;
      availableFactors: Readonly<{
        passkey: boolean;
        totp: boolean;
        recoveryCode: boolean;
      }>;
    };
