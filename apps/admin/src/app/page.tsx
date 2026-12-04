import { requirePlatformAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function AdminHome() {
  const actor = await requirePlatformAdmin();
  const supabase = await createClient();
  const { data: businesses, error } = await supabase
    .from('businesses')
    .select('id, slug, name, status, created_at')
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
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {businesses?.map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td>{b.slug}</td>
              <td>{b.status}</td>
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
