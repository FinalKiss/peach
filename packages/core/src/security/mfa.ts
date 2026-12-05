/**
 * Step-up authentication. Sensitive actions (connecting a payment processor,
 * changing payment settings, refunds, changing permissions, security
 * settings) need an MFA verification within the last few minutes, not just
 * an aal2 session that may be hours old. The database applies the same rule
 * (private.mfa_verified_within) to team changes.
 */
export const STEP_UP_MAX_AGE_SECONDS = 15 * 60;

export interface AmrEntry {
  method: string;
  timestamp: number;
}

const MFA_METHODS = new Set(['totp', 'phone', 'webauthn']);

export function lastMfaAt(amr: unknown): number | null {
  if (!Array.isArray(amr)) return null;
  let latest: number | null = null;
  for (const entry of amr) {
    if (!entry || typeof entry !== 'object') continue;
    const { method, timestamp } = entry as Partial<AmrEntry>;
    if (typeof method !== 'string' || !MFA_METHODS.has(method) || typeof timestamp !== 'number') continue;
    if (latest === null || timestamp > latest) latest = timestamp;
  }
  return latest;
}

export function mfaVerifiedWithin(
  claims: { aal?: unknown; amr?: unknown } | null | undefined,
  maxAgeSeconds: number = STEP_UP_MAX_AGE_SECONDS,
  nowMs: number = Date.now(),
): boolean {
  if (!claims || claims.aal !== 'aal2') return false;
  const at = lastMfaAt(claims.amr);
  return at !== null && nowMs / 1000 - at <= maxAgeSeconds;
}

export type MfaRoute = 'ok' | 'verify' | 'enroll';

/**
 * Where a signed-in user must go before using a hub that requires MFA.
 * nextLevel aal2 means they have a verified factor; currentLevel aal1 means
 * this session has not used it yet.
 */
export function mfaRoute(aal: { currentLevel: string | null; nextLevel: string | null } | null | undefined): MfaRoute {
  if (aal?.currentLevel === 'aal2') return 'ok';
  if (aal?.nextLevel === 'aal2') return 'verify';
  return 'enroll';
}

/** Only same-site relative paths are allowed as post-login destinations. */
export function safeNextPath(next: unknown, fallback = '/'): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\r\n]/.test(next)) return fallback;
  return next;
}
