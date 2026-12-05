'use client';
import { useActionState } from 'react';
import { addService, addStaff, savePolicy, type SetupState } from './actions';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Status({ state }: { state: SetupState }) {
  if (state.error) return <p role="alert">{state.error}</p>;
  if (state.saved) return <p role="status">Saved.</p>;
  return null;
}

export function PolicyForm({ businessId, policy }: { businessId: string; policy: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(savePolicy, {});
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={businessId} />
      <label>
        Booking, deposit and cancellation policy (customers agree to this when booking)
        <textarea name="policy" rows={5} defaultValue={policy} required minLength={20} maxLength={5000} />
      </label>
      <Status state={state} />
      <button type="submit" disabled={pending}>Save policy</button>
    </form>
  );
}

export function ServiceForm({ businessId }: { businessId: string }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(addService, {});
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={businessId} />
      <label>
        Service name
        <input name="name" required maxLength={200} placeholder="Classic full set" />
      </label>
      <label>
        Duration (minutes)
        <input name="duration" type="number" min={5} max={1440} step={5} defaultValue={60} required />
      </label>
      <label>
        Price (USD)
        <input name="price" inputMode="decimal" required placeholder="120.00" />
      </label>
      <Status state={state} />
      <button type="submit" disabled={pending}>Add service</button>
    </form>
  );
}

export function StaffForm({ businessId, services }: { businessId: string; services: Array<{ id: string; name: string }> }) {
  const [state, action, pending] = useActionState<SetupState, FormData>(addStaff, {});
  if (services.length === 0) return <p>Add a service first, then add the people who perform it.</p>;
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={businessId} />
      <label>
        Name shown to customers
        <input name="name" required maxLength={200} />
      </label>
      <fieldset>
        <legend>Services they perform</legend>
        {services.map((s) => (
          <label key={s.id} className="inline">
            <input type="checkbox" name="services" value={s.id} defaultChecked /> {s.name}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Working days</legend>
        {DAYS.map((d, i) => (
          <label key={d} className="inline">
            <input type="checkbox" name="weekdays" value={i} defaultChecked={i >= 2 && i <= 6} /> {d}
          </label>
        ))}
      </fieldset>
      <label>
        Start time
        <input name="start" type="time" defaultValue="09:00" required />
      </label>
      <label>
        End time
        <input name="end" type="time" defaultValue="17:00" required />
      </label>
      <Status state={state} />
      <button type="submit" disabled={pending}>Add staff member</button>
    </form>
  );
}
