import type { MfaCompletionResult } from "../mfa/mfa-completion.js";
import type { AuthenticatedRequestContext } from "../sessions/session.types.js";
import { PasskeyAuthenticationService } from "./passkey-authentication.service.js";
import { PasskeyRegistrationService } from "./passkey-registration.service.js";

export class PasskeyService {
  constructor(
    private readonly registration = new PasskeyRegistrationService(),
    private readonly authentication = new PasskeyAuthenticationService(),
  ) {}

  registrationOptions(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ) {
    return this.registration.options(input, schoolId, currentContext, origin);
  }

  verifyRegistration(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<MfaCompletionResult> {
    return this.registration.verify(input, schoolId, currentContext, origin);
  }

  authenticationOptions(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ) {
    return this.authentication.options(input, schoolId, currentContext, origin);
  }

  verifyAuthentication(
    input: unknown,
    schoolId: string | null,
    currentContext: AuthenticatedRequestContext | null,
    origin: string,
  ): Promise<MfaCompletionResult> {
    return this.authentication.verify(input, schoolId, currentContext, origin);
  }
}

export const passkeyService = new PasskeyService();
