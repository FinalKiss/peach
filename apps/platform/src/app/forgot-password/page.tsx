'use client';
import { useActionState } from 'react';
import { requestReset, type ForgotState } from './actions';

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState<ForgotState, FormData>(requestReset, {});
  return (
    <main className="auth">
      <h1>Reset your password</h1>
      {state.sent ? (
        <p role="status">If an account exists for that email, a reset link is on its way. It works once and expires soon.</p>
      ) : (
        <form action={action}>
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          {state.error ? <p role="alert">{state.error}</p> : null}
          <button type="submit" disabled={pending}>
            {pending ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <p>
        <a href="/login">Back to sign in</a>
      </p>
    </main>
  );
}
