import 'server-only';
import { BUSINESS_ROLES, type BusinessActor, type BusinessRole } from '@peach/core/tenancy';
import { mfaVerifiedWithin } from '@peach/core/security';
import type { User } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

/** Signed-in user with a two-step-verified session (the proxy also enforces this). */
export async function requireHubUser(): Promise<User> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect('/login');
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== 'aal2') redirect('/mfa');
  return data.user;
}

/**
 * Sensitive actions need a two-step check from the last 15 minutes. If the
 * session's last check is older, send the user to verify again and return.
 */
export async function requireRecentMfa(returnTo: string): Promise<void> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!mfaVerifiedWithin(data?.claims)) {
    redirect(`/mfa?stepup=1&next=${encodeURIComponent(returnTo)}`);
  }
}

/**
 * Resolve the signed-in user's role in one business. Returns null when they
 * are not a member. The business ID comes from the URL, but membership is
 * looked up server-side, so a forged ID simply returns null.
 */
export async function getBusinessActor(businessId: string): Promise<BusinessActor | null> {
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) return null;
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;

  const { data: membership } = await supabase
    .from('business_users')
    .select('role')
    .eq('business_id', businessId)
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!membership || !BUSINESS_ROLES.includes(membership.role as BusinessRole)) return null;

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return {
    kind: 'business_user',
    userId: userData.user.id,
    businessId,
    role: membership.role as BusinessRole,
    aal: aal?.currentLevel === 'aal2' ? 'aal2' : 'aal1',
  };
}
