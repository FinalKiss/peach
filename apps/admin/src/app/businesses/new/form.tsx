'use client';
import { useActionState } from 'react';
import { createBusiness, type CreateBusinessState } from './actions';

const TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'];

export function CreateBusinessForm() {
  const [state, action, pending] = useActionState<CreateBusinessState, FormData>(createBusiness, {});
  const err = state.fieldErrors ?? {};

  if (state.created) {
    const c = state.created;
    return (
      <section>
        <p role="status">Business created. The owner invitation for {c.ownerEmail} is valid for 7 days and works once.</p>
        {c.emailed ? (
          <p>The invitation email has been sent.</p>
        ) : (
          <>
            <p role="alert">
              Email sending is not set up, so the invitation was not emailed. Send this link to the owner yourself, privately.
              It is shown only once; if you lose it, use “Resend invitation” on the business page.
            </p>
            <p>
              <input readOnly value={c.link} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" style={{ width: '100%' }} />
            </p>
          </>
        )}
        <p>
          <a href={`/businesses/${c.businessId}`}>Open the business</a> · <a href="/">Back to all businesses</a>
        </p>
      </section>
    );
  }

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
        Owner email (they get a single-use invitation)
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
