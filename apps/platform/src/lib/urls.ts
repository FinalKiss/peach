import 'server-only';

/**
 * The hub's own origin for links in emails (password reset). Taken from
 * configuration, never from the request's Host header, so a forged header
 * cannot redirect a reset link to another site.
 */
export function hubOrigin(): string {
  if (process.env.PEACH_HUB_URL) return new URL(process.env.PEACH_HUB_URL).origin;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}
