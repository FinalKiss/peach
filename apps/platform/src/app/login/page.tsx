'use client';
import { useActionState, useEffect, useState } from 'react';
import { signIn, type LoginState } from './actions';

export default function LoginPage() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {});
  const [next, setNext] = useState('/');
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNext(params.get('next') ?? '/');
    if (params.get('error') === 'link') setNotice('That link is invalid or has expired. Request a new one.');
    if (params.get('reset') === '1') setNotice('Your password was changed. Sign in with the new password.');
  }, []);
  return (
    <main className="auth">
      <h1>Sign in</h1>
      {notice ? <p role="status">{notice}</p> : null}
      <form action={action}>
        <input type="hidden" name="next" value={next} />
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required minLength={8} />
        </label>
        {state.error ? <p role="alert">{state.error}</p> : null}
        <button type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p>
        <a href="/forgot-password">Forgot your password?</a>
      </p>
    </main>
  );
}
