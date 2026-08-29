const SAFE_ERROR_CODE_PATTERN = /^[A-Z0-9_]{1,80}$/u;

export class EmailProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable: boolean) {
    if (!SAFE_ERROR_CODE_PATTERN.test(code)) {
      throw new Error("Email provider errors require a safe machine code.");
    }

    super("The email provider could not accept the message.");
    this.name = "EmailProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}
