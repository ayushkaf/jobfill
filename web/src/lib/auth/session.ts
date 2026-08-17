import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SignJWT, jwtVerify } from 'jose';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import type { OtpPurpose } from '@/lib/auth/otp';

/**
 * Secure is keyed on the ACTUAL scheme, not on NODE_ENV.
 *
 * NODE_ENV=production over plain http (a staging box, a container behind a
 * terminating proxy that someone has not fitted TLS to yet) would set Secure
 * and the browser would silently drop the cookie — presenting as "login does
 * nothing", with no error anywhere. Reading APP_URL says what is actually true.
 *
 * sameSite stays 'strict'. Authentication here is code-based, not link-based,
 * so nothing legitimate arrives as a cross-site navigation. If a magic link is
 * ever added, the answer is a Lax-scoped landing route — NOT relaxing this.
 */
function servedOverHttps(): boolean {
  try {
    return new URL(env().APP_URL).protocol === 'https:';
  } catch {
    return false;
  }
}

export const SESSION_COOKIE = 'jobfill_session';
export const PENDING_COOKIE = 'jobfill_pending';

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const PENDING_TTL_SECONDS = 15 * 60; // long enough to receive + type a code

const ISSUER = 'jobfill';
const SESSION_AUDIENCE = 'session';
const PENDING_AUDIENCE = 'pending-otp';

function secret(): Uint8Array {
  return new TextEncoder().encode(env().JWT_SECRET);
}

/** `sameSite: 'strict'` is the CSRF defence — no cross-site request ever
 *  carries the session, so state-changing POSTs need no separate token. */
function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: servedOverHttps(),
    path: '/',
    maxAge,
  };
}

// --------------------------------------------------------------------------
// Session (fully authenticated)
// --------------------------------------------------------------------------

export type SessionClaims = { userId: string; email: string; epoch: number };

async function signSession(claims: SessionClaims): Promise<string> {
  // The epoch — not the role — travels in the token. A role claim would be a
  // copy of an authorisation decision that can be seven days stale; the epoch
  // is a revocation nonce, which is exactly what a stateless token can carry
  // safely because it only ever invalidates.
  return new SignJWT({ email: claims.email, ep: claims.epoch })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret());
}

/** Issue a fresh session cookie. Called on every successful login, which
 *  rotates the token as required. */
export async function startSession(claims: Omit<SessionClaims, 'epoch'>): Promise<void> {
  const { sessionEpoch } = await prisma.user.findUniqueOrThrow({
    where: { id: claims.userId },
    select: { sessionEpoch: true },
  });
  const jwt = await signSession({ ...claims, epoch: sessionEpoch });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, jwt, cookieOptions(SESSION_TTL_SECONDS));
  jar.delete(PENDING_COOKIE);
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(PENDING_COOKIE);
}

async function readSessionClaims(): Promise<SessionClaims | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: ISSUER,
      audience: SESSION_AUDIENCE,
    });
    // Fail closed on a pre-Phase-8 cookie with no epoch: everyone re-logs in
    // once on this deploy, which is the correct trade for revocability.
    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.ep !== 'number') {
      return null;
    }
    return { userId: payload.sub, email: payload.email, epoch: payload.ep };
  } catch {
    return null;
  }
}

export type CurrentUser = {
  id: string;
  email: string;
  role: string;
  emailVerifiedAt: Date | null;
  disabledAt: Date | null;
  createdAt: Date;
};

/**
 * Resolve the signed-in user, re-reading the DB so a deleted or de-verified
 * account cannot keep riding a still-valid JWT.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const claims = await readSessionClaims();
  if (!claims) return null;

  const user = await prisma.user.findUnique({
    where: { id: claims.userId },
    select: {
      id: true, email: true, role: true, emailVerifiedAt: true,
      disabledAt: true, createdAt: true, sessionEpoch: true, lastSeenAt: true,
    },
  });

  if (!user || !user.emailVerifiedAt) return null;

  // A disabled account stops working on its NEXT request, not at cookie
  // expiry. This is the web half; authenticateExt() is the extension half.
  if (user.disabledAt) return null;

  // Force-logout: an admin bumping sessionEpoch invalidates every outstanding
  // cookie for this user without a session table.
  if (claims.epoch !== user.sessionEpoch) return null;

  // Throttled activity stamp — powers "active users (7d)" without a write on
  // every single request.
  const FIFTEEN_MIN = 15 * 60 * 1000;
  if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > FIFTEEN_MIN) {
    void prisma.user
      .update({ where: { id: user.id }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    emailVerifiedAt: user.emailVerifiedAt,
    disabledAt: user.disabledAt,
    createdAt: user.createdAt,
  };
}

/** For pages and route handlers that must have a user. Redirects if not. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return user;
}

/** Route-handler variant: returns null instead of redirecting, so the caller
 *  can answer with a 401 JSON body. */
export async function requireUserApi(): Promise<CurrentUser | null> {
  return getCurrentUser();
}

// --------------------------------------------------------------------------
// Pending OTP challenge (half-authenticated)
// --------------------------------------------------------------------------

export type PendingClaims = { userId: string; email: string; purpose: OtpPurpose };

/**
 * Marks "this browser has cleared the first factor and owes us a code".
 * Signed and short-lived so /verify cannot be driven for an arbitrary user id.
 */
export async function startPending(claims: PendingClaims): Promise<void> {
  const jwt = await new SignJWT({ email: claims.email, purpose: claims.purpose })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(PENDING_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${PENDING_TTL_SECONDS}s`)
    .sign(secret());

  const jar = await cookies();
  jar.set(PENDING_COOKIE, jwt, cookieOptions(PENDING_TTL_SECONDS));
}

export async function getPending(): Promise<PendingClaims | null> {
  const jar = await cookies();
  const token = jar.get(PENDING_COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: ISSUER,
      audience: PENDING_AUDIENCE,
    });
    const purpose = payload.purpose;
    if (
      !payload.sub ||
      typeof payload.email !== 'string' ||
      (purpose !== 'signup' && purpose !== 'login' && purpose !== 'reset')
    ) {
      return null;
    }
    return { userId: payload.sub, email: payload.email, purpose };
  } catch {
    return null;
  }
}

export async function clearPending(): Promise<void> {
  const jar = await cookies();
  jar.delete(PENDING_COOKIE);
}
