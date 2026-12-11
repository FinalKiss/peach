'use server';
import { safeNextPath } from '@peach/core/security';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const credentials = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(200),
});

export interface LoginState {
  error?: string;
}

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = credentials.safeParse({ email: formData.get('email'), password: formData.get('password') });
  // One generic message for every failure, so the form does not reveal which accounts exist.
  const failure = { error: 'Email or password is incorrect.' };
  if (!parsed.success) return failure;
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return failure;
  // The proxy sends the user through two-step verification before `next`.
  redirect(safeNextPath(formData.get('next')));
}
