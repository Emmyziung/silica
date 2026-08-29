export class RegistrationUnavailableError extends Error {
  constructor() {
    super("The school registration could not be completed.");
    this.name = "RegistrationUnavailableError";
  }
}

export class InvalidSchoolEmailVerificationError extends Error {
  constructor() {
    super("The email verification request is invalid or has expired.");
    this.name = "InvalidSchoolEmailVerificationError";
  }
}
