import { createServerClient } from '@supabase/ssr';
import { clientIpFromHeaders, isIpAllowed } from '@peach/core/security';
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC_PATHS = ['/login', '/api/health'];

/**
 * Master Hub gate, in order:
 *   1. IP allowlist (ADMIN_IP_ALLOWLIST). Fails closed in production.
 *   2. A valid Supabase session.
 *   3. MFA completed (aal2); otherwise only /mfa is reachable.
 * Platform-admin membership is checked again on every page and by RLS.
 */
export async function proxy(request: NextRequest) {
  const production = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (!isIpAllowed(clientIpFromHeaders(request.headers), process.env.ADMIN_IP_ALLOWLIST, production)) {
    return new NextResponse('Not found', { status: 404 });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        },
      },
    },
  );

  const path = request.nextUrl.pathname;
  if (PUBLIC_PATHS.some((p) => path.startsWith(p))) return response;

  const { data } = await supabase.auth.getUser();
  if (!data.user) return NextResponse.redirect(new URL('/login', request.url));

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== 'aal2' && !path.startsWith('/mfa')) {
    return NextResponse.redirect(new URL('/mfa', request.url));
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
