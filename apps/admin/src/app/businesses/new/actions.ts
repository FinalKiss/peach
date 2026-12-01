'use server';
import { assertPlatformCan } from '@peach/core/tenancy';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requirePlatformAdmin } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

const input = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'Use lowercase letters, numbers and dashes'),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown time zone'),
  ownerEmail: z.string().trim().toLowerCase().email().max(320),
  plan: z.enum(['starter', 'professional', 'premium']),
});

export interface CreateBusinessState {
  error?: string;
  fieldErrors?: Partial<Record<keyof z.infer<typeof input>, string>>;
}

export async function createBusiness(_prev: CreateBusinessState, formData: FormData): Promise<CreateBusinessState> {
  const actor = await requirePlatformAdmin();
  assertPlatformCan(actor, 'businesses.manage');

  const parsed = input.safeParse({
    name: formData.get('name'),
    slug: formData.get('slug'),
    timezone: formData.get('timezone'),
    ownerEmail: formData.get('ownerEmail'),
    plan: formData.get('plan'),
  });
  if (!parsed.success) {
    const fieldErrors: CreateBusinessState['fieldErrors'] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof z.infer<typeof input>;
      fieldErrors[key] ??= issue.message;
    }
    return { fieldErrors };
  }
  const data = parsed.data;
  const admin = createAdminClient();

  // Invite the owner. An existing account is fine: they are simply added as owner.
  const hubUrl = process.env.PEACH_HUB_URL;
  const invite = await admin.auth.admin.inviteUserByEmail(data.ownerEmail, hubUrl ? { redirectTo: hubUrl } : undefined);
  if (invite.error && invite.error.code !== 'email_exists') {
    return { error: 'Could not send the owner invitation. Check the email address and try again.' };
  }

  const { data: businessId, error } = await admin.rpc('admin_provision_business', {
    p_actor_user_id: actor.userId,
    p_name: data.name,
    p_slug: data.slug,
    p_timezone: data.timezone,
    p_owner_email: data.ownerEmail,
    p_plan_code: data.plan,
  });
  if (error) {
    if (error.code === '23505') return { fieldErrors: { slug: 'That slug is already taken' } };
    return { error: 'The business could not be created. Nothing was saved.' };
  }
  redirect(`/?created=${encodeURIComponent(String(businessId))}`);
}
