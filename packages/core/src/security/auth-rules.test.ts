import { describe, expect, it } from 'vitest';
import { lastMfaAt, mfaRoute, mfaVerifiedWithin, safeNextPath } from './mfa';
import { passwordProblems } from './password-policy';

describe('password policy', () => {
  it('requires 12+ characters and refuses bcrypt-truncated lengths', () => {
    expect(passwordProblems('short-pass')).toContain('Use at least 12 characters.');
    expect(passwordProblems('a-reasonable passphrase')).toEqual([]);
    expect(passwordProblems('é'.repeat(40))).toContain('Use at most 72 bytes.');
  });
  it('refuses common passwords and ones containing the email or business name', () => {
    expect(passwordProblems('password1234')).toContain('This password is too common.');
    expect(passwordProblems('aaaaaaaaaaaaaa')).toContain('This password is too common.');
    expect(passwordProblems('jessica-loves-lashes', { email: 'jessica@example.com' })).toContain('Do not include your email address.');
    expect(passwordProblems('GlowLashStudio!!', { businessName: 'Glow Lash Studio' })).toContain('Do not include the business name.');
  });
});

describe('step-up MFA', () => {
  const now = 1_800_000_000_000;
  const sec = now / 1000;
  it('needs aal2 and a TOTP verification inside the window', () => {
    expect(mfaVerifiedWithin({ aal: 'aal2', amr: [{ method: 'totp', timestamp: sec - 60 }] }, 900, now)).toBe(true);
    expect(mfaVerifiedWithin({ aal: 'aal2', amr: [{ method: 'totp', timestamp: sec - 3600 }] }, 900, now)).toBe(false);
    expect(mfaVerifiedWithin({ aal: 'aal1', amr: [{ method: 'totp', timestamp: sec - 60 }] }, 900, now)).toBe(false);
    expect(mfaVerifiedWithin({ aal: 'aal2', amr: [{ method: 'password', timestamp: sec - 1 }] }, 900, now)).toBe(false);
    expect(mfaVerifiedWithin(null, 900, now)).toBe(false);
  });
  it('uses the latest MFA entry and ignores malformed ones', () => {
    expect(lastMfaAt([{ method: 'totp', timestamp: 5 }, { method: 'totp', timestamp: 9 }, { method: 'totp' }, 'x', null])).toBe(9);
    expect(lastMfaAt('nope')).toBeNull();
  });
  it('routes users to verify or enroll before the hub', () => {
    expect(mfaRoute({ currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('ok');
    expect(mfaRoute({ currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('verify');
    expect(mfaRoute({ currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('enroll');
    expect(mfaRoute(null)).toBe('enroll');
  });
});

describe('post-login redirects', () => {
  it('allow only same-site relative paths', () => {
    expect(safeNextPath('/b/123')).toBe('/b/123');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'b/1', '/x\r\nSet-Cookie: a=b', undefined]) {
      expect(safeNextPath(bad)).toBe('/');
    }
  });
});
