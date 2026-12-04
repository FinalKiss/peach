'use client';
import { useActionState } from 'react';
import { PASSWORD_MIN_LENGTH } from '@peach/core/security/password-policy';
import { setNewPassword, type ResetState } from './actions';

export default function ResetPasswordPage() {
  const [state, action, pending] = useActionState<ResetState, FormData>(setNewPassword, {});
  return (
    <main className="auth">
      <h1>Choose a new password</h1>
      <form action={action}>
        <label>
          New password
          <input name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} />
        </label>
        <label>
          Confirm new password
          <input name="confirm" type="password" autoComplete="new-password" required />
        </label>
        {state.error ? <p role="alert">{state.error}</p> : null}
        <button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save new password'}
        </button>
        <p>
          <small>You will be signed out on every device and asked to sign in again.</small>
        </p>
      </form>
    </main>
  );
}
