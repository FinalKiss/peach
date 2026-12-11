'use client';
import { useActionState } from 'react';
import {
  resendInvitation, resetOwnerMfa, revokeInvitation, sendOwnerPasswordReset, setOwnerAccess, setStatus, type ActionState,
} from './actions';

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

function useAction(action: Action) {
  return useActionState<ActionState, FormData>(action, {});
}

function Result({ state }: { state: ActionState }) {
  return (
    <>
      {state.error ? <p role="alert">{state.error}</p> : null}
      {state.message ? <p role="status">{state.message}</p> : null}
      {state.link ? (
        <input readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" style={{ width: '100%' }} />
      ) : null}
    </>
  );
}

export function ResendInvitationForm({ businessId }: { businessId: string }) {
  const [state, action, pending] = useAction(resendInvitation);
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={businessId} />
      <label>
        Send to a different email (optional)
        <input name="email" type="email" placeholder="Leave blank to reuse the last address" />
      </label>
      <button type="submit" disabled={pending}>Resend invitation (new link)</button>
      <Result state={state} />
    </form>
  );
}

export function RevokeInvitationForm({ businessId, invitationId }: { businessId: string; invitationId: string }) {
  const [state, action, pending] = useAction(revokeInvitation);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="businessId" value={businessId} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <button type="submit" disabled={pending}>Revoke</button>
      <Result state={state} />
    </form>
  );
}

export function StatusForm({ businessId, current }: { businessId: string; current: string }) {
  const [state, action, pending] = useAction(setStatus);
  return (
    <form action={action}>
      <input type="hidden" name="businessId" value={businessId} />
      <label>
        Business status
        <select name="status" defaultValue={current}>
          <option value="onboarding">Onboarding</option>
          <option value="active">Active (ready for bookings)</option>
          <option value="suspended">Suspended</option>
          <option value="closed">Closed</option>
        </select>
      </label>
      <label>
        Reason (required to suspend or close)
        <input name="reason" maxLength={500} />
      </label>
      <button type="submit" disabled={pending}>Update status</button>
      <Result state={state} />
    </form>
  );
}

export function OwnerRecoveryForms({ businessId, banned }: { businessId: string; banned: boolean }) {
  const [mfaState, mfaAction, mfaPending] = useAction(resetOwnerMfa);
  const [accessState, accessAction, accessPending] = useAction(setOwnerAccess);
  const [resetState, resetAction, resetPending] = useAction(sendOwnerPasswordReset);
  return (
    <>
      <form action={resetAction}>
        <input type="hidden" name="businessId" value={businessId} />
        <button type="submit" disabled={resetPending}>Email the owner a password reset link</button>
        <Result state={resetState} />
      </form>
      <form action={mfaAction}>
        <input type="hidden" name="businessId" value={businessId} />
        <label className="inline">
          <input type="checkbox" name="confirm" /> I verified the owner’s identity outside of email (for example by phone).
        </label>
        <button type="submit" disabled={mfaPending}>Reset two-step verification</button>
        <Result state={mfaState} />
      </form>
      <form action={accessAction}>
        <input type="hidden" name="businessId" value={businessId} />
        <input type="hidden" name="suspend" value={banned ? '0' : '1'} />
        <button type="submit" disabled={accessPending}>{banned ? 'Restore owner sign-in' : 'Suspend owner sign-in'}</button>
        <Result state={accessState} />
      </form>
    </>
  );
}
