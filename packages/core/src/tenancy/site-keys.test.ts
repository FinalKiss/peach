import { describe, expect, it } from 'vitest';
import { generateSiteKey, hashSiteKey, isWellFormedSiteKey } from './site-keys';

describe('site keys', () => {
  it('generates unique, well-formed keys with a stable hash', () => {
    const a = generateSiteKey();
    const b = generateSiteKey();
    expect(a.key).not.toEqual(b.key);
    expect(isWellFormedSiteKey(a.key)).toBe(true);
    expect(a.hash.equals(hashSiteKey(a.key))).toBe(true);
    expect(a.hash).toHaveLength(32);
    expect(a.key.startsWith(a.displayPrefix)).toBe(true);
    expect(a.displayPrefix.length).toBeLessThan(20);
  });

  it('rejects malformed keys', () => {
    expect(isWellFormedSiteKey('sk_site_short')).toBe(false);
    expect(isWellFormedSiteKey('pk_live_' + 'a'.repeat(43))).toBe(false);
  });
});
