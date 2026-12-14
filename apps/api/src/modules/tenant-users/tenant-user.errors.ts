export class TenantUserInvitationDeniedError extends Error {
  constructor() {
    super("The tenant user invitation was denied.");
    this.name = "TenantUserInvitationDeniedError";
  }
}

export class TenantUserInvitationStepUpRequiredError extends TenantUserInvitationDeniedError {}

export class TenantUserInvitationUnavailableError extends Error {
  constructor() {
    super("The tenant user invitation could not be completed.");
    this.name = "TenantUserInvitationUnavailableError";
  }
}

export class InvalidAccountActivationError extends Error {
  constructor() {
    super("The account activation request is invalid or has expired.");
    this.name = "InvalidAccountActivationError";
  }
}
