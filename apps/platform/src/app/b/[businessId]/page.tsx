import { onboardingStageLabel, stageReached, type OnboardingStage } from '@peach/core/onboarding';
import { businessCan } from '@peach/core/tenancy';
import { notFound } from 'next/navigation';
import { getBusinessActor, requireHubUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { PolicyForm, ServiceForm, StaffForm } from './forms';

export const dynamic = 'force-dynamic';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default async function BusinessPage({ params }: { params: Promise<{ businessId: string }> }) {
  await requireHubUser();
  const { businessId } = await params;
  // Membership is resolved server-side; a forged or foreign ID is a 404.
  const actor = await getBusinessActor(businessId);
  if (!actor) notFound();

  const supabase = await createClient();
  const [onboarding, settings, services, staff, rules] = await Promise.all([
    supabase.from('business_onboarding').select('name, stage, configured').eq('business_id', businessId).single(),
    supabase.from('booking_settings').select('policy_text').eq('business_id', businessId).single(),
    supabase.from('services').select('id, name, duration_minutes, price_cents, active').eq('business_id', businessId).order('sort_order'),
    supabase.from('staff').select('id, display_name, active').eq('business_id', businessId).is('archived_at', null).order('created_at'),
    supabase.from('availability_rules').select('staff_id, weekday, start_time, end_time').eq('business_id', businessId).order('weekday'),
  ]);
  if (onboarding.error || !onboarding.data) notFound();

  const stage = onboarding.data.stage as OnboardingStage;
  const canEdit = businessCan(actor, 'catalogue.manage');
  const hasPolicy = (settings.data?.policy_text ?? '').trim().length > 0;
  const steps: Array<[string, boolean]> = [
    ['Invitation accepted', stageReached(stage, 'invitation_accepted') || stage === 'suspended'],
    ['Two-step verification set up', stageReached(stage, 'account_activated') || stage === 'suspended'],
    ['At least one service', (services.data ?? []).some((s) => s.active)],
    ['Staff with services and working hours', (staff.data ?? []).length > 0 && (rules.data ?? []).length > 0],
    ['Booking policy written', hasPolicy],
    ['Approved by PEACH for bookings', stage === 'ready'],
  ];

  return (
    <main>
      <p>
        <a href="/">← Your businesses</a>
      </p>
      <h1>{onboarding.data.name}</h1>
      <p>
        Status: <strong>{onboardingStageLabel(stage)}</strong> · Your role: {actor.role}
      </p>
      {stage === 'suspended' ? <p role="alert">This business is suspended. Contact PEACH support.</p> : null}

      <h2>Setup checklist</h2>
      <ul className="checklist">
        {steps.map(([label, done]) => (
          <li key={label}>
            {done ? '✓' : '○'} {label}
          </li>
        ))}
      </ul>
      {onboarding.data.configured && stage !== 'ready' ? (
        <p>Your setup is complete. PEACH will review it and switch on bookings.</p>
      ) : null}

      <h2>Services</h2>
      <ul>
        {(services.data ?? []).map((s) => (
          <li key={s.id}>
            {s.name}: {s.duration_minutes} min, ${(s.price_cents / 100).toFixed(2)}
            {s.active ? '' : ' (inactive)'}
          </li>
        ))}
      </ul>
      {canEdit ? <ServiceForm businessId={businessId} /> : null}

      <h2>Staff and working hours</h2>
      <ul>
        {(staff.data ?? []).map((m) => (
          <li key={m.id}>
            {m.display_name}:{' '}
            {(rules.data ?? [])
              .filter((r) => r.staff_id === m.id)
              .map((r) => `${DAYS[r.weekday]} ${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)}`)
              .join(', ') || 'no hours yet'}
          </li>
        ))}
      </ul>
      {canEdit ? <StaffForm businessId={businessId} services={(services.data ?? []).filter((s) => s.active)} /> : null}

      <h2>Booking policy</h2>
      {businessCan(actor, 'settings.manage') ? (
        <PolicyForm businessId={businessId} policy={settings.data?.policy_text ?? ''} />
      ) : (
        <p>{settings.data?.policy_text ?? 'Not written yet.'}</p>
      )}
    </main>
  );
}
