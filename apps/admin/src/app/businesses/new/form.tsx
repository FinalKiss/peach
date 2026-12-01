'use client';
import { useActionState } from 'react';
import { createBusiness, type CreateBusinessState } from './actions';

const TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'];

export function CreateBusinessForm() {
  const [state, action, pending] = useActionState<CreateBusinessState, FormData>(createBusiness, {});
  const err = state.fieldErrors ?? {};
  return (
    <form action={action}>
      <label>
        Business name
        <input name="name" required maxLength={200} />
        {err.name ? <small role="alert">{err.name}</small> : null}
      </label>
      <label>
        Slug (used for the site folder and internal links)
        <input name="slug" required pattern="[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?" placeholder="glow-lash" />
        {err.slug ? <small role="alert">{err.slug}</small> : null}
      </label>
      <label>
        Time zone
        <select name="timezone" defaultValue="America/New_York">
          {TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
      </label>
      <label>
        Owner email (they get an invitation)
        <input name="ownerEmail" type="email" required />
        {err.ownerEmail ? <small role="alert">{err.ownerEmail}</small> : null}
      </label>
      <label>
        Plan
        <select name="plan" defaultValue="starter">
          <option value="starter">Starter</option>
          <option value="professional">Professional</option>
          <option value="premium">Premium</option>
        </select>
      </label>
      {state.error ? <p role="alert">{state.error}</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? 'Creating…' : 'Create business and invite owner'}
      </button>
    </form>
  );
}
