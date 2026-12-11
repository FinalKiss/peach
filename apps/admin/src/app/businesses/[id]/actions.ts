'use server';
import { generateInvitationToken, invitationExpiry, invitationLink, toByteaHex } from '@peach/core/onboarding';
import { invitationEmail, recoveryEmail } from '@peach/core/notifications';
import { assertPlatformCan } from '@peach/core/tenancy';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePlatformAdmin, requireRecentMfa } from '@/lib/auth';
import { mailConfigured, send } from '@/lib/mail';
import { createAdminClient } from '@/lib/supabase/admin';
import { hubOrigin } from '@/lib/urls';

/**
 * Master Hub actions on one business. Each one: verifies the platform admin
 * (session, MFA, role), requires a two-step check in the last 15 minutes,
 * validates input, then calls an audited database function or the Auth
 * admin API followed by an audit record.
 */
export interface ActionState {
  error?: string;
  message?: string;
  link?: string;
}

const uuid = z.string().uuid();

async function begin(formData: FormData) {
  const actor = await requirePlatformAdmin();
  assertPlatformCan(actor, 'businesses.manage');
  const businessId = uuid.parse(formData.get('businessId'));
  await requireRecentMfa(`/businesses/${businessId}`);
  return { actor, businessId, admin: createAdminClient() };
}

async function ownerOf(admin: ReturnType<typeof createAdminClient>, businessId: string): Promise<string | null> {
  const { data } = await admin
    .from('business_users')
    .select('user_id')
    .eq('business_id', businessId)
    .eq('role', 'owner')
    .order('created_at')
    .limit(1)
    .maybeSingle();
  return (data?.user_id as string | undefined) ?? null;
}

export async function resendInvitation(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  const emailRaw = String(formData.get('email') ?? '').trim();
  const email = emailRaw ? z.string().toLowerCase().email().max(320).safeParse(emailRaw) : null;
  if (email && !email.success) return { error: 'Enter a valid email address.' };

  const { token, hash } = generateInvitationToken();
  const expiresAt = invitationExpiry();
  const { error } = await admin.rpc('admin_reissue_owner_invitation', {
    p_actor_user_id: actor.userId,
    p_business_id: businessId,
    p_token_hash: toByteaHex(hash),
    p_expires_at: expiresAt.toISOString(),
    p_email: email?.data ?? null,
  });
  if (error) return { error: error.message.includes('already has an owner') ? 'This business already has an owner.' : `Could not issue a new invitation (code ${error.code ?? 'unknown'}).` };

  const { data: biz } = await admin.from('businesses').select('name, contact_email').eq('id', businessId).single();
  const to = String(biz?.contact_email ?? email?.data ?? '');
  const link = invitationLink(hubOrigin(), token);
  const sent = await send({ to, ...invitationEmail({ businessName: String(biz?.name ?? 'your business'), link, expiresAt }) });
  revalidatePath(`/businesses/${businessId}`);
  if (sent === 'sent') return { message: `A new invitation was emailed to ${to}. Earlier links no longer work.` };
  return { message: `New invitation created for ${to}. Earlier links no longer work. Email is not set up, so send this link privately. It is shown only once.`, link };
}

export async function revokeInvitation(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  const invitationId = uuid.parse(formData.get('invitationId'));
  const { error } = await admin.rpc('admin_revoke_invitation', {
    p_actor_user_id: actor.userId,
    p_invitation_id: invitationId,
    p_reason: 'revoked by platform admin',
  });
  revalidatePath(`/businesses/${businessId}`);
  return error ? { error: 'The invitation was not open, so nothing changed.' } : { message: 'Invitation revoked. The link no longer works.' };
}

const statusSchema = z.enum(['onboarding', 'active', 'suspended', 'closed']);

export async function setStatus(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  const status = statusSchema.safeParse(formData.get('status'));
  if (!status.success) return { error: 'Unknown status.' };
  const reason = String(formData.get('reason') ?? '').trim().slice(0, 500);
  const { error } = await admin.rpc('admin_set_business_status', {
    p_actor_user_id: actor.userId,
    p_business_id: businessId,
    p_status: status.data,
    p_reason: reason || null,
  });
  revalidatePath(`/businesses/${businessId}`);
  if (error) {
    const known = ['has not activated', 'not configured', 'reason is required'].find((k) => error.message.includes(k));
    return { error: known ? error.message : `Status not changed (code ${error.code ?? 'unknown'}).` };
  }
  return { message: `Status set to ${status.data}.` };
}

/** Account recovery: remove the owner's authenticators so they set up a new one at next sign-in. */
export async function resetOwnerMfa(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  if (formData.get('confirm') !== 'on') return { error: 'Confirm that you verified the owner’s identity first.' };
  const owner = await ownerOf(admin, businessId);
  if (!owner) return { error: 'This business has no owner account yet.' };
  const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: owner });
  if (error) return { error: 'Could not load the owner’s authenticators.' };
  for (const factor of data.factors) {
    const del = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: owner });
    if (del.error) return { error: 'Could not remove every authenticator. Try again.' };
  }
  await admin.rpc('admin_record_action', {
    p_actor_user_id: actor.userId, p_action: 'user.mfa_reset', p_target_user_id: owner, p_business_id: businessId,
    p_metadata: { factors_removed: data.factors.length },
  });
  revalidatePath(`/businesses/${businessId}`);
  return { message: `Removed ${data.factors.length} authenticator(s). The owner will set up a new one at next sign-in.` };
}

/** Suspend or restore the owner's ability to sign in. Suspension also stops existing sessions from refreshing. */
export async function setOwnerAccess(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  const suspend = formData.get('suspend') === '1';
  const owner = await ownerOf(admin, businessId);
  if (!owner) return { error: 'This business has no owner account yet.' };
  const { error } = await admin.auth.admin.updateUserById(owner, { ban_duration: suspend ? '876000h' : 'none' });
  if (error) return { error: 'The owner’s access could not be changed.' };
  await admin.rpc('admin_record_action', {
    p_actor_user_id: actor.userId, p_action: suspend ? 'user.suspended' : 'user.unsuspended', p_target_user_id: owner,
    p_business_id: businessId, p_metadata: {},
  });
  revalidatePath(`/businesses/${businessId}`);
  return { message: suspend ? 'Owner sign-in suspended.' : 'Owner sign-in restored.' };
}

/** Email the owner a password reset link. Only by email: the link is never shown to the admin. */
export async function sendOwnerPasswordReset(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { actor, businessId, admin } = await begin(formData);
  if (!mailConfigured()) return { error: 'Email sending is not set up, so a reset link cannot be sent.' };
  const owner = await ownerOf(admin, businessId);
  if (!owner) return { error: 'This business has no owner account yet.' };
  const { data: user } = await admin.auth.admin.getUserById(owner);
  const email = user.user?.email;
  if (!email) return { error: 'The owner account has no email address.' };
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
  if (error || !data.properties?.hashed_token) return { error: 'Could not create a reset link.' };
  const link = new URL('/auth/confirm', hubOrigin());
  link.searchParams.set('token_hash', data.properties.hashed_token);
  link.searchParams.set('type', 'recovery');
  link.searchParams.set('next', '/reset-password');
  const sent = await send({ to: email, ...recoveryEmail({ link: link.toString() }) });
  if (sent !== 'sent') return { error: 'The reset email could not be sent.' };
  await admin.rpc('admin_record_action', {
    p_actor_user_id: actor.userId, p_action: 'user.password_reset_sent', p_target_user_id: owner, p_business_id: businessId, p_metadata: {},
  });
  return { message: `Password reset email sent to ${email}.` };
}
