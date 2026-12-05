import { timingSafeEqual } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get('authorization') ?? '';
  if (!secret || secret.length < 32) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Vercel Cron: mark lapsed holds expired. Slots are already freed without
 * it (availability ignores lapsed holds and a new hold expires them), so a
 * daily run is housekeeping; it works on any Vercel plan.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return new Response('Not found', { status: 404 });
  const { data, error } = await createAdminClient().rpc('job_expire_holds');
  if (error) return Response.json({ ok: false }, { status: 500 });
  return Response.json({ ok: true, expired: data });
}
