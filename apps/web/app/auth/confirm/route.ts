import { createServerClient } from '@supabase/ssr';
import type { EmailOtpType } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * The link in the confirmation and password emails comes here.
 * Set the Supabase email templates to:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email   (confirm sign-up)
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery (reset password)
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const token_hash = searchParams.get('token_hash');
  const type = searchParams.get('type') as EmailOtpType | null;
  const store = await cookies();
  const db = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: { getAll: () => store.getAll(), setAll: (l) => l.forEach(({ name, value, options }) => store.set(name, value, options)) },
  });
  if (token_hash && type) {
    const { error } = await db.auth.verifyOtp({ token_hash, type });
    if (!error) {
      if (type === 'recovery') return NextResponse.redirect(`${origin}/auth/reset`);
      return NextResponse.redirect(`${origin}/login?confirmed=1`);
    }
  }
  return NextResponse.redirect(`${origin}/login?link=expired`);
}
