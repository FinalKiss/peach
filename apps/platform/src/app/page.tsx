import { onboardingStageLabel } from '@peach/core/onboarding';
import { requireHubUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Lists the businesses this user belongs to. Row-level security does the filtering. */
export default async function HubHome() {
  const user = await requireHubUser();
  const supabase = await createClient();
  const { data: businesses, error } = await supabase
    .from('business_onboarding')
    .select('business_id, name, stage')
    .order('name');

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
