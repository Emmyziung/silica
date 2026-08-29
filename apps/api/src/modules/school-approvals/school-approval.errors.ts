export class SchoolApprovalDeniedError extends Error {
  constructor() {
    super("The school approval request was denied.");
    this.name = "SchoolApprovalDeniedError";
  }
}
