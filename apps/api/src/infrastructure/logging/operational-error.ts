const DIAGNOSTIC_ERROR_TYPES = new Set([
  "AggregateError",
  "PrismaClientInitializationError",
  "PrismaClientKnownRequestError",
  "PrismaClientRustPanicError",
  "PrismaClientUnknownRequestError",
  "PrismaClientValidationError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
]);

const DIAGNOSTIC_SYSTEM_CODES = new Set([
  "EACCES",
  "EADDRINUSE",
  "EADDRNOTAVAIL",
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);

export function serializeOperationalError(error: unknown): { type: string; code?: string } {
  if (!(error instanceof Error)) return { type: "UnknownError" };

  const type = DIAGNOSTIC_ERROR_TYPES.has(error.name) ? error.name : "Error";
  const { code, errorCode } = error as Error & { code?: unknown; errorCode?: unknown };
  const diagnosticCode = type.startsWith("PrismaClient") ? (code ?? errorCode) : code;

  if (typeof diagnosticCode === "string" && (
    DIAGNOSTIC_SYSTEM_CODES.has(diagnosticCode) ||
    (type.startsWith("PrismaClient") && /^P\d{4}$/u.test(diagnosticCode))
  )) {
    return { type, code: diagnosticCode };
  }
  return { type };
}
