import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * Service-role client for the few hub operations that cannot run as the
 * signed-in user: looking up and accepting an invitation, and creating the
 * invited owner's account. Never imported by client components; the key is
 * not a NEXT_PUBLIC_ variable (checked in CI).
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('Supabase admin credentials are not configured');
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}
