'use client';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { activateMembership } from './actions';

type Stage =
  | { kind: 'loading' }
  | { kind: 'enroll'; factorId: string; qrCode: string; secret: string }
  | { kind: 'verify'; factorId: string }
  | { kind: 'error'; message: string };

function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

/**
 * Two-step verification for the Business Hub. Required for every hub user:
 * set up an authenticator app on first sign-in, then enter a code on each
 * new session and again before sensitive actions (step-up).
 */
export default function MfaPage() {
  const supabase = createClient();
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [intro, setIntro] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('welcome') === '1') setIntro('Your account is ready. One more step: protect it with two-step verification.');
    if (params.get('stepup') === '1') setIntro('For your security, confirm it is you before making this change.');
    (async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) return setStage({ kind: 'error', message: 'Could not load your security settings. Refresh to try again.' });
      const verified = data.totp.find((f) => f.status === 'verified');
      if (verified) return setStage({ kind: 'verify', factorId: verified.id });
      // Abandoned, never-verified setups are removed so an old QR code can never be completed later.
      for (const factor of data.all) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const friendlyName = `PEACH ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
      const enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName });
      if (enrolled.error) {
        return setStage({ kind: 'error', message: `Could not start authenticator setup (${enrolled.error.code ?? 'error'}). Refresh to try again.` });
      }
      setStage({ kind: 'enroll', factorId: enrolled.data.id, qrCode: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (stage.kind !== 'enroll' && stage.kind !== 'verify') return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: stage.factorId, code: code.trim() });
    if (error) {
      setBusy(false);
      return setMessage('That code did not work. Try the newest code from your app.');
    }
    await activateMembership();
    window.location.assign(nextPath());
  }

  if (stage.kind === 'loading') return <main className="auth">Loading…</main>;
  if (stage.kind === 'error') return <main className="auth"><p role="alert">{stage.message}</p></main>;

  return (
    <main className="auth">
      <h1>Two-step verification</h1>
      {intro ? <p role="status">{intro}</p> : null}
      {stage.kind === 'enroll' ? (
        <>
          <p>Scan this with an authenticator app (such as Google Authenticator, 1Password or Authy), then enter the 6-digit code.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stage.qrCode} alt="Authenticator QR code" width={180} height={180} />
          <p>
            Or enter this key: <code>{stage.secret}</code>
          </p>
          <p>
            <small>Keep this key private. Never share it or a screenshot of this page.</small>
          </p>
        </>
      ) : (
        <p>Enter the 6-digit code from your authenticator app.</p>
      )}
      <form onSubmit={submit}>
        <label>
          Code
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
        </label>
        {message ? <p role="alert">{message}</p> : null}
        <button type="submit" disabled={busy}>
          Verify
        </button>
      </form>
      <p>
        <small>Lost your authenticator? Contact PEACH support to reset it after we confirm your identity.</small>
      </p>
      <form action="/auth/signout" method="post">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
