'use server';
import { createClient } from '@/lib/supabase/server';

/**
 * Called right after a successful two-step check. The database function
 * itself refuses unless the session is aal2, then marks the user's
 * memberships activated (first time only) and audits it.
 */
export async function activateMembership(): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('mark_membership_activated');
  return { ok: !error };
}
