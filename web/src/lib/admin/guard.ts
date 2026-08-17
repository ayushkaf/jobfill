import 'server-only';

import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { auditIp } from '@/lib/net/client-ip';
import { getCurrentUser } from '@/lib/auth/session';
import type { AuditActor } from '@/lib/admin/audit';

/**
 * Server-side role check, re-read from the database on EVERY request.
 *
 * The role is deliberately NOT a JWT claim: a claim is a copy of an
 * authorisation decision that can be up to seven days stale, so a demoted admin
 * would keep console access until their cookie expired. The extra query is the
 * price of the guarantee.
 *
 * Middleware cannot be this boundary — it runs on the Edge runtime with no
 * database access — so `src/middleware.ts` only does the cheap cookie-presence
 * redirect and every admin page and route calls one of these.
 */

export type AdminContext = {
  actor: AuditActor;
  userId: string;
  email: string;
};

async function resolveAdmin(): Promise<AdminContext | null> {
  // getCurrentUser() already rejects a disabled account and a stale session
  // epoch, so an admin who was disabled or force-logged-out fails here too.
  const user = await getCurrentUser();
  if (!user || user.role !== 'admin') return null;

  return {
    userId: user.id,
    email: user.email,
    actor: { userId: user.id, email: user.email, role: user.role },
  };
}

/** For admin PAGES. Redirects a non-admin rather than confirming the route exists. */
export async function requireAdminPage(): Promise<AdminContext> {
  const ctx = await resolveAdmin();
  // Deliberately /dashboard, not /login or a 403: a signed-in non-admin
  // learning that /admin exists and rejected them is a small leak with no
  // upside.
  if (!ctx) redirect('/dashboard');
  return ctx;
}

/** For admin API ROUTES. Returns null so the caller can answer 404. */
export async function requireAdminApi(): Promise<AdminContext | null> {
  return resolveAdmin();
}

/**
 * Request metadata for the audit trail.
 *
 * The IP comes from auditIp(), which returns null unless the request provably
 * arrived through the trusted proxy. The previous implementation read the first
 * X-Forwarded-For value directly — a header any client can set — so anyone
 * could have written a chosen IP into a permanent, append-only record. A blank
 * is strictly better than a plausible lie in evidence.
 */
export async function requestContext(): Promise<{ ip: string | null; userAgent: string | null }> {
  const h = await headers();
  return {
    ip: auditIp(h),
    userAgent: h.get('user-agent'),
  };
}
