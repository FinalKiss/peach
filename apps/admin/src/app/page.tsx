import { onboardingStageLabel } from '@peach/core/onboarding';
import { requirePlatformAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function AdminHome() {
  const actor = await requirePlatformAdmin();
  const supabase = await createClient();
  // Read through the admin's own session: RLS allows platform admins (aal2) to read.
  const { data: businesses, error } = await supabase
    .from('business_onboarding')
    .select('business_id, slug, name, stage, invitation_email, invitation_expires_at, created_at')
    .order('created_at', { ascending: false });

  return (
    <main>
      <h1>PEACH Master Hub</h1>
      <p>
        Signed in as platform <strong>{actor.role}</strong>.
      </p>
      <h2>Businesses</h2>
      <p>
        <a href="/businesses/new">Create a business</a>
      </p>
      {error ? (
        <p role="alert">
          Could not load businesses. <small>(code {error.code ?? 'unknown'})</small>
        </p>
      ) : null}
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Slug</th>
            <th>Onboarding</th>
            <th>Owner invitation</th>
          </tr>
        </thead>
        <tbody>
          {businesses?.map((b) => (
            <tr key={b.business_id}>
              <td>
                <a href={`/businesses/${b.business_id}`}>{b.name}</a>
              </td>
              <td>{b.slug}</td>
              <td>{onboardingStageLabel(b.stage)}</td>
              <td>{b.invitation_email ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action="/auth/signout" method="post">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
