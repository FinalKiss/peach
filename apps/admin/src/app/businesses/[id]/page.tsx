import { onboardingStageLabel, stageReached, type OnboardingStage } from '@peach/core/onboarding';
import { notFound } from 'next/navigation';
import { requirePlatformAdmin } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { OwnerRecoveryForms, ResendInvitationForm, RevokeInvitationForm, StatusForm } from './forms';

export const dynamic = 'force-dynamic';

function when(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET' : '—';
}

export default async function BusinessDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();

  const [onboarding, business, invitations, members, audit] = await Promise.all([
    supabase.from('business_onboarding').select('*').eq('business_id', id).maybeSingle(),
    supabase.from('businesses').select('status, contact_email, created_at').eq('id', id).maybeSingle(),
    supabase.from('business_invitations').select('id, email, role, created_at, expires_at, accepted_at, revoked_at, revoke_reason').eq('business_id', id).order('created_at', { ascending: false }),
    supabase.from('business_users').select('user_id, role, activated_at, created_at').eq('business_id', id),
    supabase.from('audit_logs').select('id, occurred_at, actor_type, action, target_type').eq('business_id', id).order('occurred_at', { ascending: false }).limit(25),
  ]);
  if (!onboarding.data || !business.data) notFound();

  const stage = onboarding.data.stage as OnboardingStage;
  const owner = (members.data ?? []).find((m) => m.role === 'owner');
  // Account details live in Supabase Auth; read them with the service role after the admin check above.
  let ownerInfo: { email?: string; banned: boolean; factors: number; lastSignIn?: string | null } | null = null;
  if (owner) {
    const admin = createAdminClient();
    const [{ data: u }, { data: f }] = await Promise.all([
      admin.auth.admin.getUserById(owner.user_id),
      admin.auth.admin.mfa.listFactors({ userId: owner.user_id }),
    ]);
    const bannedUntil = u.user?.banned_until ? new Date(u.user.banned_until) : null;
    ownerInfo = {
      ...(u.user?.email ? { email: u.user.email } : {}),
      banned: Boolean(bannedUntil && bannedUntil > new Date()),
      factors: (f?.factors ?? []).filter((x) => x.status === 'verified').length,
      lastSignIn: u.user?.last_sign_in_at ?? null,
    };
  }

  const steps: OnboardingStage[] = ['created', 'invitation_pending', 'invitation_accepted', 'account_activated', 'configuration_completed', 'ready'];

  return (
    <main>
      <p>
        <a href="/">← All businesses</a>
      </p>
      <h1>{onboarding.data.name}</h1>
      <p>
        <strong>{onboardingStageLabel(stage)}</strong> · slug {onboarding.data.slug} · created {when(business.data.created_at)}
      </p>

      <h2>Onboarding</h2>
      <ol>
        {steps.map((s) => (
          <li key={s}>
            {stageReached(stage, s) ? '✓' : '○'} {onboardingStageLabel(s)}
          </li>
        ))}
      </ol>
      <StatusForm businessId={id} current={business.data.status} />

      <h2>Owner invitations</h2>
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Sent</th>
            <th>Expires</th>
            <th>State</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(invitations.data ?? []).map((i) => {
            const open = !i.accepted_at && !i.revoked_at;
            const expired = open && new Date(i.expires_at) <= new Date();
            const state = i.accepted_at ? `Accepted ${when(i.accepted_at)}` : i.revoked_at ? `Revoked (${i.revoke_reason ?? ''})` : expired ? 'Expired' : 'Pending';
            return (
              <tr key={i.id}>
                <td>{i.email}</td>
                <td>{when(i.created_at)}</td>
                <td>{when(i.expires_at)}</td>
                <td>{state}</td>
                <td>{open && !expired ? <RevokeInvitationForm businessId={id} invitationId={i.id} /> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!owner ? <ResendInvitationForm businessId={id} /> : null}

      <h2>Owner account</h2>
      {owner && ownerInfo ? (
        <>
          <p>
            {ownerInfo.email} · two-step verification: {ownerInfo.factors > 0 ? 'on' : 'not set up'} · activated {when(owner.activated_at)} · last sign-in{' '}
            {when(ownerInfo.lastSignIn)} {ownerInfo.banned ? '· SIGN-IN SUSPENDED' : ''}
          </p>
          <OwnerRecoveryForms businessId={id} banned={ownerInfo.banned} />
        </>
      ) : (
        <p>No owner account yet. It is created when the invitation is accepted.</p>
      )}

      <h2>Recent activity</h2>
      <ul>
        {(audit.data ?? []).map((a) => (
          <li key={a.id}>
            {when(a.occurred_at)}: {a.action} <small>({a.actor_type})</small>
          </li>
        ))}
      </ul>
    </main>
  );
}
