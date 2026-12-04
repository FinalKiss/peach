'use client';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type Stage =
  | { kind: 'loading' }
  | { kind: 'enroll'; factorId: string; qrCode: string; secret: string }
  | { kind: 'verify'; factorId: string }
  | { kind: 'error'; message: string };

/** TOTP enrolment on first visit, then a code check on every new session. */
export default function MfaPage() {
  const supabase = createClient();
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState(false);

  useEffect(() => {
    setStepUp(new URLSearchParams(window.location.search).get('stepup') === '1');
    (async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) return setStage({ kind: 'error', message: 'Could not load your security settings.' });
      const verified = data.totp.find((f) => f.status === 'verified');
      if (verified) return setStage({ kind: 'verify', factorId: verified.id });
      // Remove abandoned, never-verified setups so a QR code that was seen
      // (or screenshotted) earlier can never be completed later.
      for (const factor of data.all) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      // Friendly names must be unique per user, so include the date and time.
      const friendlyName = `PEACH admin ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
      const enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName });
      if (enrolled.error) {
        return setStage({
          kind: 'error',
          message: `Could not start authenticator setup (${enrolled.error.code ?? enrolled.error.message}). Refresh to try again.`,
        });
      }
      setStage({
        kind: 'enroll',
        factorId: enrolled.data.id,
        qrCode: enrolled.data.totp.qr_code,
        secret: enrolled.data.totp.secret,
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (stage.kind !== 'enroll' && stage.kind !== 'verify') return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: stage.factorId, code: code.trim() });
    setBusy(false);
    if (error) return setMessage('That code did not work. Try the newest code from your app.');
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/');
  }

  if (stage.kind === 'loading') return <main className="auth">Loading…</main>;
  if (stage.kind === 'error') return <main className="auth"><p role="alert">{stage.message}</p></main>;

  return (
    <main className="auth">
      <h1>Two-step verification</h1>
      {stepUp ? <p role="status">Confirm it is you before making changes.</p> : null}
      {stage.kind === 'enroll' ? (
        <>
          <p>Scan this with an authenticator app, then enter the 6-digit code.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stage.qrCode} alt="Authenticator QR code" width={180} height={180} />
          <p>
            Or enter this key: <code>{stage.secret}</code>
          </p>
        </>
      ) : (
        <p>Enter the 6-digit code from your authenticator app.</p>
      )}
      <form onSubmit={submit}>
        <label>
          Code
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </label>
        {message ? <p role="alert">{message}</p> : null}
        <button type="submit" disabled={busy}>
          Verify
        </button>
      </form>
    </main>
  );
}
