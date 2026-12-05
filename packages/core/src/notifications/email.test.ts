import { describe, expect, it, vi } from 'vitest';
import { invitationEmail, sendEmail } from './email';

describe('sendEmail', () => {
  const msg = { to: 'owner@example.com', subject: 'Hi', text: 'Body' };

  it('does nothing when not configured', async () => {
    const f = vi.fn();
    expect(await sendEmail({ apiKey: undefined, from: 'x@peach.test' }, msg, f)).toBe('not_configured');
    expect(f).not.toHaveBeenCalled();
  });

  it('posts plain text to Resend with the key in the header only', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    expect(await sendEmail({ apiKey: 're_test', from: 'PEACH <hi@peach.test>' }, msg, f)).toBe('sent');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer re_test');
    expect(JSON.parse(init.body)).toEqual({ from: 'PEACH <hi@peach.test>', to: ['owner@example.com'], subject: 'Hi', text: 'Body' });
  });

  it('reports failures and refuses header injection', async () => {
    const bad = vi.fn().mockResolvedValue(new Response('no', { status: 422 }));
    expect(await sendEmail({ apiKey: 'k', from: 'f@x.test' }, msg, bad)).toBe('failed');
    const thrown = vi.fn().mockRejectedValue(new Error('network'));
    expect(await sendEmail({ apiKey: 'k', from: 'f@x.test' }, msg, thrown)).toBe('failed');
    const f = vi.fn();
    expect(await sendEmail({ apiKey: 'k', from: 'f@x.test' }, { ...msg, to: 'a@x.test,b@x.test' }, f)).toBe('failed');
    expect(f).not.toHaveBeenCalled();
  });
});

describe('invitationEmail', () => {
  it('includes the link and expiry, and strips newlines from the business name', () => {
    const m = invitationEmail({ businessName: 'Glow\r\nBcc: x', link: 'https://hub/invite#t=abc', expiresAt: new Date('2026-12-08T00:00:00Z') });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.text).toContain('https://hub/invite#t=abc');
    expect(m.text).toContain('Tue, 08 Dec 2026');
  });
});
