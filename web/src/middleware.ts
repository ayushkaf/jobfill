import { NextResponse, type NextRequest } from 'next/server';

/**
 * Two jobs, both cheap, both Edge-safe:
 *
 *   1. A routing hint based on the PRESENCE of the session cookie — never its
 *      signature. The real authorisation happens in `(app)/layout.tsx` via
 *      `requireUser()` and in every `/admin` page via `requireAdmin*`, both of
 *      which verify the JWT and re-read the user from the database.
 *   2. The Content-Security-Policy, which needs a per-request nonce and so
 *      cannot live in `next.config.mjs` with the static headers.
 *
 * Deliberately imports nothing from `@/lib` so it stays Edge-runtime safe.
 */
const SESSION_COOKIE = 'jobfill_session';

const PROTECTED = ['/dashboard', '/settings', '/profiles', '/admin'];
const AUTH_PAGES = ['/login', '/register'];

/**
 * `process.env` is INLINED into the Edge bundle at build time. That is a
 * limitation everywhere else in this file's neighbourhood, but here it is
 * exactly right: the dev/prod distinction is fixed when the bundle is built.
 * It does mean CSP_MODE cannot be changed by restarting — see DEPLOY.md.
 */
const IS_PROD = process.env.NODE_ENV === 'production';
const REPORT_ONLY = (process.env.CSP_MODE ?? 'report-only') !== 'enforce';

function makeNonce(): string {
  // crypto.getRandomValues + btoa. `Buffer` does not exist on the Edge runtime.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

function cspFor(nonce: string, isHttps: boolean): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
    // 'unsafe-eval' outside production is NOT laziness: React Refresh and the
    // Next dev overlay evaluate code via eval, and without it the very first
    // `next dev` page load breaks — at which point someone deletes the policy
    // entirely, which is the failure this whole arrangement exists to avoid.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${IS_PROD ? '' : " 'unsafe-eval'"}`,
    // 'unsafe-inline' for styles is unavoidable, not an oversight: the admin
    // dashboard sets style={{ height: computed }} on its bar charts. That is a
    // style ATTRIBUTE — nonces cannot cover attributes, and hashes cannot cover
    // a value computed per request.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    ...(isHttps ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);

  const nonce = makeNonce();
  const isHttps = req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
  const csp = cspFor(nonce, isHttps);
  const cspHeader = REPORT_ONLY
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';

  // Next reads the nonce off the REQUEST header named exactly
  // `Content-Security-Policy`, by regex against script-src. `x-nonce` is only a
  // convenience for our own components; Next ignores it.
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('Content-Security-Policy', csp);
  requestHeaders.set('x-nonce', nonce);

  /**
   * Expect `<link rel="preload" as="script">` violations under
   * 'strict-dynamic': those tags are parser-inserted and are not nonced. They
   * are noisy and harmless. Do not read the console, conclude the policy is
   * broken, and delete it — that is the predictable failure mode here.
   */
  const decorate = (res: NextResponse) => {
    res.headers.set(cspHeader, csp);
    // The static set is emitted by next.config headers(), but middleware
    // short-circuits the pipeline on the redirects below, so those responses
    // would otherwise carry no security headers at all.
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Frame-Options', 'DENY');
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    return res;
  };

  if (!hasSession && PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return decorate(NextResponse.redirect(url));
  }

  if (hasSession && AUTH_PAGES.includes(pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return decorate(NextResponse.redirect(url));
  }

  return decorate(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  matcher: [
    /**
     * Everything except static assets and `/api`.
     *
     * The `api` exclusion is load-bearing rather than an optimisation. If a
     * maintenance gate or an IP limiter is ever added to this file, excluding
     * /api keeps it from taking `/api/health` down with it — which would make
     * planned maintenance indistinguishable from a crash to every monitor
     * watching the box.
     */
    '/((?!api|_next/static|_next/image|favicon.ico).*)',
  ],
};
