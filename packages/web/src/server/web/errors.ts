export type WebErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_INPUT"
  | "BLOCKED_URL"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "UPSTREAM_FAILED"
  | "INVALID_RESPONSE"
  | "TIMEOUT"
  | "UNSUPPORTED_CONTENT";

export class WebError extends Error {
  constructor(
    readonly code: WebErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WebError";
  }
}
