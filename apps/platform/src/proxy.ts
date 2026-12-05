import { createServerClient } from '@supabase/ssr';
import { mfaRoute } from '@peach/core/security';
import { NextResponse, type NextRequest } from 'next/server';

/** Reachable without signing in. */
const PUBLIC_PATHS = ['/login', '/api/health', '/invite', '/forgot-password', '/auth/confirm'];
/** Server-to-server booking API: authenticated by site key, not by session. */
const API_PATHS = ['/api/v1', '/api/jobs'];
/** Reachable while signed in but before two-step verification. */
const MFA_PATHS = ['/mfa', '/auth/signout'];

function matches(path: string, prefixes: string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * Refreshes the Supabase session cookie on every request, sends signed-out
 * users to /login and users without a two-step-verified session to /mfa.
 * Authorization is NOT decided here: pages and actions check membership and
 * role, and row-level security enforces it in the database.
 */
export async function proxy(request: NextRequest) {
  if (matches(request.nextUrl.pathname, API_PATHS)) return NextResponse.next();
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

  // getUser() validates the token with Supabase Auth; never trust getSession() alone on the server.
  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  if (matches(path, PUBLIC_PATHS)) return response;

  // Keep any refreshed session cookies when redirecting.
  const redirectTo = (url: URL) => {
    const r = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) r.cookies.set(cookie);
    return r;
  };

  if (!data.user) {
    const login = new URL('/login', request.url);
    if (path !== '/') login.searchParams.set('next', path);
    return redirectTo(login);
  }

  if (!matches(path, MFA_PATHS)) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (mfaRoute(aal) !== 'ok') {
      const mfa = new URL('/mfa', request.url);
      if (path !== '/') mfa.searchParams.set('next', path);
      return redirectTo(mfa);
    }
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
