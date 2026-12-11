import { requireHubUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { signOutEverywhere, startPasswordChange } from './actions';

export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const user = await requireHubUser();
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const totp = factors?.totp.filter((f) => f.status === 'verified') ?? [];

  return (
    <main>
      <p>
        <a href="/">← Your businesses</a>
      </p>
      <h1>Your account</h1>
      <p>
        Signed in as <strong>{user.email}</strong>
      </p>
      <h2>Two-step verification</h2>
      <p>{totp.length > 0 ? `On (${totp.length} authenticator app${totp.length > 1 ? 's' : ''}).` : 'Not set up.'}</p>
      <h2>Password</h2>
      <form action={startPasswordChange}>
        <button type="submit">Change password</button>
      </form>
      <h2>Sessions</h2>
      <p>Lost a device or signed in somewhere you no longer trust? This signs you out on every browser and device.</p>
      <form action={signOutEverywhere}>
        <button type="submit">Sign out everywhere</button>
      </form>
    </main>
  );
}
