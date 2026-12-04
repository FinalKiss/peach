import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Lists the businesses this user belongs to. Row-level security does the filtering. */
export default async function HubHome() {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) redirect('/login');

  const { data: businesses, error } = await supabase
    .from('businesses')
    .select('id, name, status')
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
          <li key={b.id}>
            {b.name} <small>({b.status})</small>
          </li>
        ))}
      </ul>
      <form action="/auth/signout" method="post">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
