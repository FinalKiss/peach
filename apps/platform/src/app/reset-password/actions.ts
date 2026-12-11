'use server';
import { passwordProblems } from '@peach/core/security';
import { redirect } from 'next/navigation';
import { requireHubUser, requireRecentMfa } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export interface ResetState {
  error?: string;
}

/**
 * Reached from a recovery link (or the account page). The proxy has already
 * required two-step verification, so a stolen inbox alone cannot take over
 * the account. Other sessions are signed out after the change.
 */
export async function setNewPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const user = await requireHubUser();
  await requireRecentMfa('/reset-password');
  const password = String(formData.get('password') ?? '');
  const confirm = String(formData.get('confirm') ?? '');
  const problems = passwordProblems(password, { email: user.email ?? '' });
  if (problems.length > 0) return { error: problems.join(' ') };
  if (password !== confirm) return { error: 'The passwords do not match.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === 'same_password') return { error: 'Choose a password you have not used here before.' };
    return { error: 'Your password could not be changed. Try again.' };
  }
  await supabase.auth.signOut({ scope: 'global' });
  redirect('/login?reset=1');
}
