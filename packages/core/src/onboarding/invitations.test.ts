import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  generateInvitationToken, hashInvitationToken, invitationExpiry, invitationLink, isWellFormedInvitationToken, toByteaHex,
} from './invitations';
import { onboardingStageLabel, stageReached } from './lifecycle';

describe('invitation tokens', () => {
  it('are 256-bit, unique, and stored only as a SHA-256 hash', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const { token, hash } = generateInvitationToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      expect(hash).toEqual(createHash('sha256').update(token).digest());
      seen.add(token);
    }
    expect(seen.size).toBe(200);
  });

  it('rejects malformed tokens before hashing', () => {
    for (const bad of ['', 'short', 'x'.repeat(44), `${'a'.repeat(42)}!`, null, 42]) {
      expect(isWellFormedInvitationToken(bad)).toBe(false);
    }
    expect(() => hashInvitationToken('nope')).toThrow(/Malformed/);
  });

  it('formats hashes as bytea hex for RPC calls', () => {
    expect(toByteaHex(Buffer.from([0, 255, 16]))).toBe('\\x00ff10');
  });

  it('puts the token in the URL fragment, never the path or query', () => {
    const url = new URL(invitationLink('https://hub.example/some/path?x=1', 'a'.repeat(43)));
    expect(url.pathname).toBe('/invite');
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#t=${'a'.repeat(43)}`);
  });

  it('expires after seven days', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(invitationExpiry(now).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });
});

describe('onboarding stages', () => {
  it('labels known stages and orders the happy path', () => {
    expect(onboardingStageLabel('invitation_pending')).toBe('Owner invited, invitation pending');
    expect(onboardingStageLabel('bogus')).toBe('Unknown');
    expect(stageReached('account_activated', 'invitation_accepted')).toBe(true);
    expect(stageReached('invitation_accepted', 'account_activated')).toBe(false);
    expect(stageReached('invitation_expired', 'invitation_pending')).toBe(false);
    expect(stageReached('suspended', 'created')).toBe(false);
  });
});
