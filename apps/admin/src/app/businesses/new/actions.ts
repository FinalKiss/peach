'use server';
import { generateInvitationToken, invitationExpiry, invitationLink, toByteaHex } from '@peach/core/onboarding';
import { invitationEmail } from '@peach/core/notifications';
import { assertPlatformCan } from '@peach/core/tenancy';
import { z } from 'zod';
import { requirePlatformAdmin, requireRecentMfa } from '@/lib/auth';
import { send } from '@/lib/mail';
import { createAdminClient } from '@/lib/supabase/admin';
import { hubOrigin } from '@/lib/urls';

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
  created?: {
    businessId: string;
    ownerEmail: string;
    emailed: boolean;
    /** Shown once, only when the email could not be sent. Never stored. */
    link?: string;
  };
}

export async function createBusiness(_prev: CreateBusinessState, formData: FormData): Promise<CreateBusinessState> {
  const actor = await requirePlatformAdmin();
  assertPlatformCan(actor, 'businesses.manage');
  await requireRecentMfa('/businesses/new');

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

  // Token is generated here; only its hash reaches the database.
  const { token, hash } = generateInvitationToken();
  const expiresAt = invitationExpiry();
  const { data: rows, error } = await createAdminClient().rpc('admin_create_business', {
    p_actor_user_id: actor.userId,
    p_name: data.name,
    p_slug: data.slug,
    p_timezone: data.timezone,
    p_owner_email: data.ownerEmail,
    p_plan_code: data.plan,
    p_token_hash: toByteaHex(hash),
    p_expires_at: expiresAt.toISOString(),
  });
  if (error) {
    if (error.code === '23505') return { fieldErrors: { slug: 'That slug is already taken' } };
    return { error: `The business could not be created. Nothing was saved. (code ${error.code ?? 'unknown'})` };
  }
  const businessId = (rows as Array<{ business_id: string }>)[0]!.business_id;

  const link = invitationLink(hubOrigin(), token);
  const result = await send({ to: data.ownerEmail, ...invitationEmail({ businessName: data.name, link, expiresAt }) });
  return {
    created: {
      businessId,
      ownerEmail: data.ownerEmail,
      emailed: result === 'sent',
      ...(result === 'sent' ? {} : { link }),
    },
  };
}
