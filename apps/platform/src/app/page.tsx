import { onboardingStageLabel } from '@peach/core/onboarding';
import { requireHubUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/**
 * Lists the businesses this user is a member of. Row-level security also lets
 * platform admins read every business, so filter by membership explicitly:
 * the hub only opens businesses the user belongs to.
 */
export default async function HubHome() {
  const user = await requireHubUser();
  const supabase = await createClient();
  const memberships = await supabase.from('business_users').select('business_id').eq('user_id', user.id);
  const ids = (memberships.data ?? []).map((m) => m.business_id as string);
  const { data: businesses, error } = ids.length
    ? await supabase.from('business_onboarding').select('business_id, name, stage').in('business_id', ids).order('name')
    : { data: [], error: memberships.error };

  return (
    <main>
      <h1>Your businesses</h1>
      {error ? (
        <p role="alert">
          Could not load businesses. <small>(code {error.code ?? 'unknown'})</small>
        </p>
      ) : null}
      {businesses && businesses.length === 0 ? <p>You are not a member of any business yet.</p> : null}
      <ul>
        {businesses?.map((b) => (
          <li key={b.business_id}>
            <a href={`/b/${b.business_id}`}>{b.name}</a> <small>({onboardingStageLabel(b.stage)})</small>
          </li>
        ))}
      </ul>
      <p>
        <small>Signed in as {user.email}.</small> <a href="/account">Account and security</a>
      </p>
      <form action="/auth/signout" method="post">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
