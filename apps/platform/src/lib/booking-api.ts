import 'server-only';
import { hashSiteKey, isWellFormedSiteKey } from '@peach/core/tenancy';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Shared plumbing for /api/v1. Business websites call these endpoints from
 * their own servers with `Authorization: Bearer sk_site_…`. The key is only
 * hashed here; the database resolves the tenant from the hash and every
 * query then runs as the restricted booking_api role under row-level
 * security. No tenant ID is ever taken from the request.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) return json({ error: err.code }, err.status);
  console.error('booking api error', err instanceof Error ? err.message : 'unknown');
  return json({ error: 'internal_error' }, 500);
}

export function siteKeyHash(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!isWellFormedSiteKey(key)) throw new ApiError(401, 'invalid_site_key');
  return `\\x${hashSiteKey(key).toString('hex')}`;
}

// Per-instance limiter: a first line of defence against a runaway or abusive
// caller. Holds get a database-backed limit in the next increment.
const WINDOW_MS = 60_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(request: Request, keyHash: string, limit: number): void {
  const client = request.headers.get('x-peach-client-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const id = `${keyHash}:${client}`;
  const now = Date.now();
  const bucket = buckets.get(id);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(id, { count: 1, resetAt: now + WINDOW_MS });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) throw new ApiError(429, 'rate_limited');
}

/** Call an api_* database function, mapping database refusals to HTTP errors. */
export async function callApi<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createAdminClient().rpc(fn, args);
  if (error) {
    if (error.message.includes('invalid site key')) throw new ApiError(401, 'invalid_site_key');
    if (error.message.includes('service not found')) throw new ApiError(404, 'service_not_found');
    if (error.code === '23514' || error.code === '22P02') throw new ApiError(400, 'invalid_request');
    throw new Error(`database call ${fn} failed (${error.code ?? 'unknown'})`);
  }
  return data as T;
}
