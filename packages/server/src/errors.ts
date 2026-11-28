import type { output, ZodTypeAny } from 'zod';
import type { ApiErrorCode } from '@sm/shared';

/** An error with an HTTP status and a code the browser can act on. Its message is shown to people. */
export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'That record') => new ApiError(404, 'NOT_FOUND', `${what} wasn't found.`);
export const forbidden = (message = "You don't have permission to do that.") => new ApiError(403, 'FORBIDDEN', message);
export const conflict = (message: string) => new ApiError(409, 'CONFLICT', message);
export const invalid = (message: string, details?: unknown) => new ApiError(400, 'VALIDATION', message, details);

/** Validates input with a shared schema; anything invalid becomes a 400 that lists the fields. */
export function parseInput<S extends ZodTypeAny>(schema: S, input: unknown): output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data as output<S>;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  throw invalid('Some fields are not valid.', { fields });
}

/** Reads a positive whole number route parameter such as `:id`. */
export function idParam(value: unknown): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) throw notFound();
  return id;
}
