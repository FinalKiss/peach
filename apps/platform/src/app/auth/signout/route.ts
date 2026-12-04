import { safeNextPath } from '@peach/core/security';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/** Signs out this browser. "Sign out everywhere" lives on the account page. */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const next = safeNextPath(form?.get('next'), '/login');
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: 'local' });
  return NextResponse.redirect(new URL(next, request.url), { status: 303 });
}
