import { NextResponse, type NextRequest } from 'next/server';

/**
 * Cheap routing hint only — it checks for the *presence* of the session cookie,
 * never its signature. The real authorisation happens in `(app)/layout.tsx` via
 * `requireUser()`, which verifies the JWT and re-reads the user from the DB.
 *
 * Deliberately imports nothing from `@/lib` so it stays Edge-runtime safe.
 */
const SESSION_COOKIE = 'jobfill_session';

const PROTECTED = ['/dashboard', '/settings', '/profiles', '/admin'];
const AUTH_PAGES = ['/login', '/register'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);

  if (!hasSession && PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }

  if (hasSession && AUTH_PAGES.includes(pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/settings/:path*',
    '/profiles/:path*',
    // Cookie-presence only. The ROLE check cannot live here — middleware runs
    // on the Edge runtime with no database — so every /admin page and route
    // calls requireAdmin* itself.
    '/admin/:path*',
    '/login',
    '/register',
  ],
};
