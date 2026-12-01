import 'server-only';
import { BUSINESS_ROLES, type BusinessActor, type BusinessRole } from '@peach/core/tenancy';
import { createClient } from '@/lib/supabase/server';

/**
 * Resolve the signed-in user's role in one business. Returns null when they
 * are not a member. The business ID comes from the URL, but membership is
 * looked up server-side, so a forged ID simply returns null.
 */
export async function getBusinessActor(businessId: string): Promise<BusinessActor | null> {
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
