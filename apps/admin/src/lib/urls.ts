import 'server-only';

const PRODUCTION_HUB = 'https://peach-two-hazel.vercel.app';

/**
 * Business Hub origin used in invitation and recovery links. Comes from
 * configuration and Vercel's own build variables, never from request
 * headers, so links can never be built from untrusted input.
 *
 * On a Vercel preview, links point at the hub preview of the same branch so
 * the whole flow can be tested before production.
 */
export function hubOrigin(): string {
  const ref = process.env.VERCEL_GIT_COMMIT_REF;
  if (process.env.VERCEL_ENV === 'preview' && ref) {
    const slug = ref.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return `https://peach-git-${slug}-final-kiss.vercel.app`;
  }
  return new URL(process.env.PEACH_HUB_URL ?? PRODUCTION_HUB).origin;
}
