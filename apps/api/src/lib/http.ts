import type { Context } from 'hono';
import type { ZodType } from 'zod';

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Record') => new AppError(404, `${what} not found`);
export const forbidden = (message = 'You do not have permission to do this') => new AppError(403, message, 'FORBIDDEN');
export const invalid = (message: string) => new AppError(422, message);
export const conflict = (message: string) => new AppError(409, message);

export function parseWith<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.');
    if (!fields[key]) fields[key] = issue.message;
  }
  throw new AppError(422, result.error.issues[0]?.message ?? 'Invalid input', 'VALIDATION', fields);
}

export async function parseBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let data: unknown;
  try {
    data = await c.req.json();
  } catch {
    throw new AppError(400, 'Request body must be valid JSON');
  }
  return parseWith(schema, data);
}

export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

const buckets = new Map<string, { count: number; resetAt: number }>();

/** In-process limiter. Put a shared limiter at the proxy when running more than one API instance. */
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    if (buckets.size > 50_000) buckets.clear();
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > max) throw new AppError(429, 'Too many attempts. Please wait a few minutes and try again.');
}

export const resetRateLimits = () => buckets.clear();

export const pageOf = (c: Context) => {
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 50, 1), 500);
  const page = Math.max(Number(c.req.query('page')) || 1, 1);
  return { limit, offset: (page - 1) * limit, page };
};
