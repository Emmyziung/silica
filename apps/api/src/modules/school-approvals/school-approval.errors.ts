import { ERROR_CODES } from "../../shared/errors/error-codes.js";
import { ForbiddenError } from "../../shared/errors/http-errors.js";

export class SchoolApprovalDeniedError extends ForbiddenError {
  constructor() {
    super({
      code: ERROR_CODES.SCHOOL_APPROVAL_DENIED,
      message: "The school approval request was denied.",
    });
    this.name = "SchoolApprovalDeniedError";
  }
}
