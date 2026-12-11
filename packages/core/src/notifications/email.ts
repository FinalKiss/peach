/**
 * Minimal transactional email sender (Resend HTTP API). Server-only: the API
 * key comes from RESEND_API_KEY and is never sent to a browser. Plain text
 * only, so business names and other data can never inject markup.
 */
export interface EmailConfig {
  apiKey: string | undefined;
  from: string | undefined;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export type SendResult = 'sent' | 'not_configured' | 'failed';

export function emailConfigured(config: EmailConfig): boolean {
  return Boolean(config.apiKey && config.from);
}

export async function sendEmail(
  config: EmailConfig,
  message: EmailMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  if (!config.apiKey || !config.from) return 'not_configured';
  if (/[\r\n]/.test(message.subject) || /[\r\n,;]/.test(message.to)) return 'failed';
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.from, to: [message.to], subject: message.subject, text: message.text }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

export function invitationEmail(input: { businessName: string; link: string; expiresAt: Date }): Omit<EmailMessage, 'to'> {
  const name = input.businessName.replace(/[\r\n]+/g, ' ').slice(0, 200);
  const expires = input.expiresAt.toUTCString();
  return {
    subject: `You're invited to manage ${name} on PEACH`,
    text: [
      `You've been invited to set up ${name} on PEACH.`,
      '',
      'Open this link to create your account, choose a password and turn on two-step verification:',
      input.link,
      '',
      `The link works once and expires ${expires}.`,
      "If you weren't expecting this, you can ignore this email.",
    ].join('\n'),
  };
}

export function recoveryEmail(input: { link: string }): Omit<EmailMessage, 'to'> {
  return {
    subject: 'Reset your PEACH password',
    text: [
      'PEACH support started a password reset for your account.',
      '',
      'Open this link to choose a new password. You will also be asked for your two-step verification code:',
      input.link,
      '',
      "If you didn't ask PEACH for help, contact us right away.",
    ].join('\n'),
  };
}
