import type { ApiError, ApiErrorCode } from '@screen-compiler/shared';

const STATUS: Record<ApiErrorCode, 400 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 503> = {
  INVALID_JSON: 400,
  NOT_FOUND: 404,
  CLIENT_OUTDATED: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  VALIDATION_ERROR: 422,
  UNKNOWN_COMPONENT: 422,
  RATE_LIMITED: 429,
  CLIENT_BUSY: 429,
  SERVER_BUSY: 503,
  WORK_LIMIT_EXCEEDED: 503,
  INTERNAL_ERROR: 500,
};

/** A failure that is the client's or the service's documented answer, not a bug: never reported. */
export class ApiFailure extends Error {
  readonly code: ApiErrorCode;
  readonly status: (typeof STATUS)[ApiErrorCode];
  readonly details?: Record<string, unknown>;
  readonly headers: Record<string, string>;

  constructor(
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiFailure';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
    this.headers = headers;
  }

  /** The body from spec/interfaces.md. `message` never holds uploaded content. */
  body(): ApiError {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

/** The answer for anything nobody expected. Says nothing about what went wrong. */
export function internalError(): ApiFailure {
  return new ApiFailure('INTERNAL_ERROR', 'Something went wrong on our side. Please try again.');
}

/** Minimal shape of a zod schema, so this app needs no zod dependency of its own. */
export interface BodySchema<T> {
  safeParse(
    data: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: ZodIssueLike[] } };
}

interface ZodIssueLike {
  path: readonly PropertyKey[];
  message: string;
}

/** Checks a request body against its schema, or throws 422 VALIDATION_ERROR with the issues. */
export function validate<T>(schema: BodySchema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw new ApiFailure('VALIDATION_ERROR', 'The request doesn’t match what this endpoint takes.', {
    issues: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  });
}
