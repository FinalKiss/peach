'use server';
import { redirect } from 'next/navigation';
import { requireHubUser, requireRecentMfa } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

/** Revokes every refresh token for this user: all browsers and devices. */
export async function signOutEverywhere(): Promise<void> {
  await requireHubUser();
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: 'global' });
  redirect('/login');
}

/** Changing the password is a sensitive security setting: requires a fresh two-step check. */
export async function startPasswordChange(): Promise<void> {
  await requireHubUser();
  await requireRecentMfa('/reset-password');
  redirect('/reset-password');
}
