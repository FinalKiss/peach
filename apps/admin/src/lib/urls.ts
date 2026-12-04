import 'server-only';

/**
 * Business Hub origin used in invitation and recovery links. Comes from
 * configuration (PEACH_HUB_URL), never from request headers. Falls back to
 * the production hub so links are never built from untrusted input.
 */
export function hubOrigin(): string {
  return new URL(process.env.PEACH_HUB_URL ?? 'https://peach-two-hazel.vercel.app').origin;
}
