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
  code: string;
  path: readonly PropertyKey[];
  message: string;
}

/**
 * What each zod issue code is called in the 422 body. Zod's own messages quote the client's
 * input back (an unknown key, a bad value), and `message` never holds uploaded content, so
 * only the project's own `custom` messages, written in its schemas, are passed through.
 */
const ISSUE_MESSAGES: Record<string, string> = {
  invalid_type: 'is missing or has the wrong type',
  too_big: 'is too big or too long',
  too_small: 'is too small or too short',
  invalid_format: 'is not in the expected format',
  not_multiple_of: 'is not a multiple of the step this endpoint takes',
  unrecognized_keys: 'has a key this endpoint doesn’t take',
  invalid_union: 'doesn’t match any of the shapes this endpoint takes',
  invalid_key: 'has a key that isn’t allowed',
  invalid_element: 'has an entry that isn’t allowed',
  invalid_value: 'is not one of the values this endpoint takes',
};
const FALLBACK_MESSAGE = 'is not valid';

/** Most issues and longest path segment a 422 repeats: a client picks the keys, so cap them. */
const MAX_ISSUES = 20;
const MAX_SEGMENT = 40;

function pathSegment(segment: PropertyKey): string {
  const text = String(segment);
  return text.length > MAX_SEGMENT ? `${text.slice(0, MAX_SEGMENT)}…` : text;
}

function validationError(issues: { path: string; message: string }[]): ApiFailure {
  return new ApiFailure('VALIDATION_ERROR', 'The request doesn’t match what this endpoint takes.', {
    issues,
  });
}

/** 422 VALIDATION_ERROR for a body refused as a whole, with no one place to point at. */
export function invalidBody(message: string): ApiFailure {
  return validationError([{ path: '', message }]);
}

/** Checks a request body against its schema, or throws 422 VALIDATION_ERROR with the issues. */
export function validate<T>(schema: BodySchema<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw validationError(
    result.error.issues.slice(0, MAX_ISSUES).map((issue) => ({
      path: issue.path.map(pathSegment).join('.'),
      message:
        issue.code === 'custom' ? issue.message : (ISSUE_MESSAGES[issue.code] ?? FALLBACK_MESSAGE),
    })),
  );
}
