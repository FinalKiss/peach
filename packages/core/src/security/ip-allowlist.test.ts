import { describe, expect, it } from 'vitest';
import { clientIpFromHeaders, isIpAllowed } from './ip-allowlist';

describe('admin IP allowlist', () => {
  it('fails closed in production when not configured', () => {
    expect(isIpAllowed('1.2.3.4', undefined, true)).toBe(false);
    expect(isIpAllowed('1.2.3.4', '', true)).toBe(false);
    expect(isIpAllowed('1.2.3.4', undefined, false)).toBe(true);
  });

  it('matches exact addresses and IPv4 ranges', () => {
    const list = '203.0.113.7, 198.51.100.0/24, 2001:db8::1';
    expect(isIpAllowed('203.0.113.7', list, true)).toBe(true);
    expect(isIpAllowed('198.51.100.200', list, true)).toBe(true);
    expect(isIpAllowed('198.51.101.1', list, true)).toBe(false);
    expect(isIpAllowed('2001:DB8::1', list, true)).toBe(true);
    expect(isIpAllowed('10.0.0.1', list, true)).toBe(false);
    expect(isIpAllowed(null, list, true)).toBe(false);
  });

  it('rejects malformed input', () => {
    expect(isIpAllowed('999.1.1.1', '0.0.0.0/8', true)).toBe(false);
    expect(isIpAllowed('1.2.3.4', '1.2.3.0/40', true)).toBe(false);
  });

  it('reads the first forwarded address', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7');
    expect(clientIpFromHeaders(new Headers({ 'x-real-ip': '198.51.100.1' }))).toBe('198.51.100.1');
    expect(clientIpFromHeaders(new Headers())).toBeNull();
  });
});
