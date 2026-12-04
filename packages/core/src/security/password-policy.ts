/**
 * Password rules for PEACH accounts (NIST SP 800-63B style: length over
 * composition rules). Supabase hashes with bcrypt, which ignores bytes past
 * 72, so longer passwords are refused rather than silently truncated.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 72;

const COMMON = new Set([
  'password1234', 'password12345', '123456789012', 'qwertyuiop12', 'letmein12345', 'welcome12345',
  'iloveyou1234', 'admin1234567', 'passw0rd1234', 'peachpeach12', 'changeme1234', '111111111111',
]);

export function passwordProblems(password: string, context: { email?: string; businessName?: string } = {}): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) problems.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) problems.push(`Use at most ${PASSWORD_MAX_BYTES} bytes.`);
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) problems.push('This password is too common.');
  const local = context.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) problems.push('Do not include your email address.');
  const name = context.businessName?.toLowerCase().replace(/\s+/g, '');
  if (name && name.length >= 4 && lower.replace(/\s+/g, '').includes(name)) problems.push('Do not include the business name.');
  return problems;
}
