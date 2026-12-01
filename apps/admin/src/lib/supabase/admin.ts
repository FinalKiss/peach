import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * Service-role client. Bypasses row-level security, so it is used only in
 * server actions AFTER requirePlatformAdmin() and a permission check, and
 * every write it makes is audited in the database function it calls.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error('Supabase admin credentials are not configured');
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}
