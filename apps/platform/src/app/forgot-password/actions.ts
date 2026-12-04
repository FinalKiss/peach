'use server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { hubOrigin } from '@/lib/urls';

export interface ForgotState {
  sent?: boolean;
  error?: string;
}

export async function requestReset(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = z.string().trim().toLowerCase().email().max(320).safeParse(formData.get('email'));
  if (!email.success) return { error: 'Enter a valid email address.' };
  const supabase = await createClient();
  // The link returns to /auth/confirm, which exchanges it for a short-lived
  // recovery session; /reset-password then also requires two-step verification.
  await supabase.auth.resetPasswordForEmail(email.data, {
    redirectTo: `${hubOrigin()}/auth/confirm?next=/reset-password`,
  });
  // Same answer whether or not the account exists.
  return { sent: true };
}
