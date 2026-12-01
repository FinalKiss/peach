import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptToken, encryptToken, needsRotation, parseKeyring } from './token-crypto';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');

describe('token encryption', () => {
  it('round-trips and never contains the plaintext', () => {
    const ring = parseKeyring(`1:${k1}`, '1');
    const secret = 'EAAAEsquare-access-token-value';
    const ct = encryptToken(ring, secret, 'integration:abc:access');
    expect(ct.includes(Buffer.from(secret))).toBe(false);
    expect(decryptToken(ring, ct, 'integration:abc:access')).toBe(secret);
  });

  it('uses a fresh IV each time', () => {
    const ring = parseKeyring(`1:${k1}`, '1');
    expect(encryptToken(ring, 'x', 'c').equals(encryptToken(ring, 'x', 'c'))).toBe(false);
  });

  it('fails if the ciphertext is moved to another record', () => {
    const ring = parseKeyring(`1:${k1}`, '1');
    const ct = encryptToken(ring, 'secret', 'integration:abc:access');
    expect(() => decryptToken(ring, ct, 'integration:xyz:access')).toThrow();
  });

  it('fails if the ciphertext is tampered with', () => {
    const ring = parseKeyring(`1:${k1}`, '1');
    const ct = encryptToken(ring, 'secret', 'c');
    ct[ct.length - 1] = ct[ct.length - 1]! ^ 1;
    expect(() => decryptToken(ring, ct, 'c')).toThrow();
  });

  it('supports key rotation', () => {
    const old = parseKeyring(`1:${k1}`, '1');
    const ct = encryptToken(old, 'secret', 'c');
    const rotated = parseKeyring(`1:${k1},2:${k2}`, '2');
    expect(decryptToken(rotated, ct, 'c')).toBe('secret');
    expect(needsRotation(rotated, ct)).toBe(true);
    expect(needsRotation(rotated, encryptToken(rotated, 'secret', 'c'))).toBe(false);
  });

  it('rejects weak or missing configuration', () => {
    expect(() => parseKeyring(undefined, '1')).toThrow(/not configured/);
    expect(() => parseKeyring(`1:${randomBytes(16).toString('base64')}`, '1')).toThrow(/32 bytes/);
    expect(() => parseKeyring(`1:${k1}`, '2')).toThrow(/not in the keyring/);
  });
});
