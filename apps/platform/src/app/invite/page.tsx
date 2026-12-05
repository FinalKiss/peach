'use client';
import { useActionState, useEffect, useState } from 'react';
import { PASSWORD_MIN_LENGTH } from '@peach/core/security/password-policy';
import { acceptAsSignedInUser, acceptWithNewAccount, lookupInvitation, type AcceptState, type InvitationInfo } from './actions';

const STORAGE_KEY = 'peach.invite';

const CLOSED: Record<string, string> = {
  expired: 'This invitation has expired. Ask PEACH to send you a new one.',
  revoked: 'This invitation was replaced or cancelled. Use the newest invitation email, or ask PEACH for a new one.',
  accepted: 'This invitation has already been used. Sign in to continue.',
  unavailable: 'This business is not accepting new members right now.',
  invalid: 'This invitation link is not valid. Check that you opened the full link from the email.',
};

/**
 * The token arrives in the URL fragment (#t=...), which the browser never
 * sends to a server. It is moved to session storage and removed from the
 * address bar straight away.
 */
export default function InvitePage() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [newState, newAction, newPending] = useActionState<AcceptState, FormData>(acceptWithNewAccount, {});
  const [existingState, existingAction, existingPending] = useActionState<AcceptState, FormData>(acceptAsSignedInUser, {});

  useEffect(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('t');
    const t = fromHash ?? window.sessionStorage.getItem(STORAGE_KEY);
    if (fromHash) {
      window.sessionStorage.setItem(STORAGE_KEY, fromHash);
      window.history.replaceState(null, '', '/invite');
    }
    if (!t) {
      setInfo({ state: 'invalid' });
      return;
    }
    setToken(t);
    lookupInvitation(t)
      .then((result) => {
        if (result.state !== 'pending') window.sessionStorage.removeItem(STORAGE_KEY);
        setInfo(result);
      })
      .catch(() => setInfo({ state: 'invalid' }));
  }, []);

  if (!info) return <main className="auth">Checking your invitation…</main>;
  if (info.state !== 'pending') {
    return (
      <main className="auth">
        <h1>Invitation</h1>
        <p role="alert">{CLOSED[info.state]}</p>
        <p>
          <a href="/login">Go to sign in</a>
        </p>
      </main>
    );
  }

  const signedInAsInvitee = info.signedInEmail && info.signedInEmail.toLowerCase() === info.email?.toLowerCase();

  return (
    <main className="auth">
      <h1>Join {info.businessName} on PEACH</h1>
      <p>
        This invitation is for <strong>{info.email}</strong>.
      </p>

      {info.accountExists ? (
        signedInAsInvitee ? (
          <form action={existingAction}>
            <input type="hidden" name="token" value={token ?? ''} />
            {existingState.error ? <p role="alert">{existingState.error}</p> : null}
            <button type="submit" disabled={existingPending}>
              {existingPending ? 'Accepting…' : 'Accept invitation'}
            </button>
          </form>
        ) : (
          <>
            <p>You already have a PEACH account. Sign in with {info.email} to accept.</p>
            {info.signedInEmail ? (
              <form action="/auth/signout" method="post">
                <input type="hidden" name="next" value="/login?next=/invite" />
                <button type="submit">Sign out of {info.signedInEmail}</button>
              </form>
            ) : (
              <p>
                <a href="/login?next=/invite">Sign in</a>
              </p>
            )}
          </>
        )
      ) : (
        <form action={newAction}>
          <input type="hidden" name="token" value={token ?? ''} />
          <label>
            Choose a password
            <input name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} />
            <small>At least {PASSWORD_MIN_LENGTH} characters. A short sentence works well.</small>
            {newState.fieldErrors?.password ? <small role="alert">{newState.fieldErrors.password}</small> : null}
          </label>
          <label>
            Confirm password
            <input name="confirm" type="password" autoComplete="new-password" required />
            {newState.fieldErrors?.confirm ? <small role="alert">{newState.fieldErrors.confirm}</small> : null}
          </label>
          {newState.error ? <p role="alert">{newState.error}</p> : null}
          <button type="submit" disabled={newPending}>
            {newPending ? 'Creating your account…' : 'Create account and continue'}
          </button>
          <p>
            <small>Next you will set up two-step verification with an authenticator app.</small>
          </p>
        </form>
      )}
    </main>
  );
}
