import { ERROR_CODES } from "../../shared/errors/error-codes.js";
import { NotFoundError } from "../../shared/errors/http-errors.js";

export function tenantNotFoundError(): NotFoundError {
  return new NotFoundError({
    code: ERROR_CODES.TENANT_NOT_FOUND,
    message: "The school could not be resolved.",
  });
}
