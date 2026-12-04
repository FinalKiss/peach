import 'server-only';
import { mfaVerifiedWithin } from '@peach/core/security';
import { PLATFORM_ROLES, type PlatformActor, type PlatformRole } from '@peach/core/tenancy';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

/** Every admin page calls this. Non-admins get a 404 so the hub's existence is not confirmed. */
export async function requirePlatformAdmin(): Promise<PlatformActor> {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect('/login');

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== 'aal2') redirect('/mfa');

  const { data: admin } = await supabase
    .from('platform_admins')
    .select('role')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!admin || !PLATFORM_ROLES.includes(admin.role as PlatformRole)) notFound();
  return { kind: 'platform_admin', userId: userData.user.id, role: admin.role as PlatformRole, aal: 'aal2' };
}

/**
 * Every Master Hub change needs a two-step check from the last 15 minutes
 * (stronger than the Business Hub, where only sensitive actions need it).
 */
export async function requireRecentMfa(returnTo: string): Promise<void> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!mfaVerifiedWithin(data?.claims)) {
    redirect(`/mfa?stepup=1&next=${encodeURIComponent(returnTo)}`);
  }
}
