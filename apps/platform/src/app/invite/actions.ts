'use server';
import { hashInvitationToken, isWellFormedInvitationToken, toByteaHex } from '@peach/core/onboarding';
import { passwordProblems } from '@peach/core/security';
import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

export type InvitationState = 'pending' | 'expired' | 'revoked' | 'accepted' | 'unavailable' | 'invalid';

export interface InvitationInfo {
  state: InvitationState;
  businessName?: string;
  email?: string;
  accountExists?: boolean;
  /** Email of whoever is signed in on this browser right now, if anyone. */
  signedInEmail?: string | null;
}

interface InvitationRow {
  invitation_id: string;
  business_name: string;
  email: string;
  role: string;
  state: Exclude<InvitationState, 'invalid'>;
  expires_at: string;
  account_exists: boolean;
}

async function fetchInvitation(token: unknown): Promise<{ row: InvitationRow; hash: string } | null> {
  if (!isWellFormedInvitationToken(token)) return null;
  const hash = toByteaHex(hashInvitationToken(token));
  const { data, error } = await createAdminClient().rpc('get_invitation', { p_token_hash: hash });
  if (error) throw new Error(`Invitation lookup failed (${error.code ?? 'unknown'})`);
  const row = (data as InvitationRow[] | null)?.[0];
  return row ? { row, hash } : null;
}

export async function lookupInvitation(token: string): Promise<InvitationInfo> {
  const found = await fetchInvitation(token);
  if (!found) return { state: 'invalid' };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const { row } = found;
  if (row.state !== 'pending') return { state: row.state, businessName: row.business_name };
  return {
    state: 'pending',
    businessName: row.business_name,
    email: row.email,
    accountExists: row.account_exists,
    signedInEmail: data.user?.email ?? null,
  };
}

export interface AcceptState {
  error?: string;
  fieldErrors?: { password?: string; confirm?: string };
}

/** New owner: create the account with a password, accept, sign in, then set up two-step verification. */
export async function acceptWithNewAccount(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const token = formData.get('token');
  const password = String(formData.get('password') ?? '');
  const confirm = String(formData.get('confirm') ?? '');

  const found = await fetchInvitation(token);
  if (!found || found.row.state !== 'pending') return { error: 'This invitation is no longer valid. Ask PEACH for a new one.' };
  const { row, hash } = found;
  if (row.account_exists) return { error: 'An account already exists for this email. Sign in to accept instead.' };

  const problems = passwordProblems(password, { email: row.email, businessName: row.business_name });
  if (problems.length > 0) return { fieldErrors: { password: problems.join(' ') } };
  if (password !== confirm) return { fieldErrors: { confirm: 'The passwords do not match.' } };

  const admin = createAdminClient();
  // The invitation link reached this person's inbox, which verifies the email address.
  const created = await admin.auth.admin.createUser({ email: row.email, password, email_confirm: true });
  if (created.error || !created.data.user) {
    return { error: 'Your account could not be created. Try again, or ask PEACH for a new invitation.' };
  }
  const userId = created.data.user.id;

  const accepted = await admin.rpc('accept_invitation', { p_token_hash: hash, p_user_id: userId });
  if (accepted.error) {
    // Compensate: never leave an account behind without the membership it was created for.
    await admin.auth.admin.deleteUser(userId);
    return { error: 'This invitation could not be accepted. It may have just been used or revoked.' };
  }

  const supabase = await createClient();
  await supabase.auth.signOut({ scope: 'local' });
  const signedIn = await supabase.auth.signInWithPassword({ email: row.email, password });
  if (signedIn.error) redirect('/login?next=/mfa');
  redirect('/mfa?welcome=1');
}

/** Existing account: the signed-in user's email must match the invitation (checked again in the database). */
export async function acceptAsSignedInUser(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const found = await fetchInvitation(formData.get('token'));
  if (!found || found.row.state !== 'pending') return { error: 'This invitation is no longer valid. Ask PEACH for a new one.' };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: 'Sign in first.' };
  if ((data.user.email ?? '').toLowerCase() !== found.row.email.toLowerCase()) {
    return { error: `This invitation is for ${found.row.email}. Sign out and sign in with that account.` };
  }
  const accepted = await createAdminClient().rpc('accept_invitation', { p_token_hash: found.hash, p_user_id: data.user.id });
  if (accepted.error) {
    if (accepted.error.code === '23505') return { error: 'You are already a member of this business.' };
    return { error: 'This invitation could not be accepted. It may have just been used or revoked.' };
  }
  redirect('/mfa?welcome=1');
}
