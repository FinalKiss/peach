'use server';
import { assertBusinessCan, type BusinessPermission } from '@peach/core/tenancy';
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getBusinessActor } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

/**
 * Setup actions for owners and managers. The business ID comes from the
 * form, so every action re-resolves the caller's membership server-side and
 * all writes go through the user's own session, where row-level security
 * enforces the tenant boundary again.
 */
async function actorFor(formData: FormData, permission: BusinessPermission) {
  const businessId = String(formData.get('businessId') ?? '');
  const actor = await getBusinessActor(businessId);
  if (!actor) notFound();
  assertBusinessCan(actor, permission);
  return actor;
}

export interface SetupState {
  error?: string;
  saved?: boolean;
}

const policySchema = z.string().trim().min(20, 'Write at least a sentence or two.').max(5000);

export async function savePolicy(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const actor = await actorFor(formData, 'settings.manage');
  const text = policySchema.safeParse(formData.get('policy'));
  if (!text.success) return { error: text.error.issues[0]?.message ?? 'Invalid policy' };
  const supabase = await createClient();
  const { data: current } = await supabase
    .from('booking_settings')
    .select('policy_text, policy_version')
    .eq('business_id', actor.businessId)
    .single();
  if (current?.policy_text === text.data) return { saved: true };
  const { error } = await supabase
    .from('booking_settings')
    .update({ policy_text: text.data, policy_version: (current?.policy_version ?? 0) + 1, updated_at: new Date().toISOString() })
    .eq('business_id', actor.businessId);
  if (error) return { error: 'The policy could not be saved.' };
  revalidatePath(`/b/${actor.businessId}`);
  return { saved: true };
}

const serviceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  duration: z.coerce.number().int().min(5).max(1440),
  price: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter a price like 85 or 85.00'),
});

export async function addService(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const actor = await actorFor(formData, 'catalogue.manage');
  const parsed = serviceSchema.safeParse({
    name: formData.get('name'),
    duration: formData.get('duration'),
    price: formData.get('price'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid service' };
  const [whole, frac = ''] = parsed.data.price.split('.');
  const priceCents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  const supabase = await createClient();
  const { error } = await supabase.from('services').insert({
    business_id: actor.businessId,
    name: parsed.data.name,
    duration_minutes: parsed.data.duration,
    price_cents: priceCents,
  });
  if (error) return { error: 'The service could not be added.' };
  revalidatePath(`/b/${actor.businessId}`);
  return { saved: true };
}

const staffSchema = z.object({
  name: z.string().trim().min(1).max(200),
  services: z.array(z.string().uuid()).min(1, 'Pick at least one service.'),
  weekdays: z.array(z.coerce.number().int().min(0).max(6)).min(1, 'Pick at least one working day.'),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

export async function addStaff(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const actor = await actorFor(formData, 'catalogue.manage');
  const parsed = staffSchema.safeParse({
    name: formData.get('name'),
    services: formData.getAll('services'),
    weekdays: formData.getAll('weekdays'),
    start: formData.get('start'),
    end: formData.get('end'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid staff member' };
  if (parsed.data.end <= parsed.data.start) return { error: 'The end time must be after the start time.' };
  const supabase = await createClient();
  // One transaction in the database; runs with the caller's permissions.
  const { error } = await supabase.rpc('add_staff_member', {
    p_business_id: actor.businessId,
    p_display_name: parsed.data.name,
    p_service_ids: parsed.data.services,
    p_weekdays: parsed.data.weekdays,
    p_start: parsed.data.start,
    p_end: parsed.data.end,
  });
  if (error) return { error: 'The staff member could not be added.' };
  revalidatePath(`/b/${actor.businessId}`);
  return { saved: true };
}
