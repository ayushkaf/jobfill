import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';

export const OTP_PURPOSES = ['signup', 'login', 'reset'] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;

/** Send throttles, per email address. */
const SEND_LIMIT_PER_MINUTE = 1;
const SEND_LIMIT_PER_HOUR = 5;

/**
 * OTPs are stored as HMAC-SHA256(code, pepper) rather than bcrypt.
 *
 * The search space of a 6-digit code is only 10^6, so a plain digest would be
 * trivially reversible from a database dump. Keying the digest with the
 * server-side pepper (JWT_SECRET, which lives in env and not in the DB) means a
 * dump alone reveals nothing, while verification stays fast enough to run on
 * every attempt.
 */
function pepper(): Buffer {
  return Buffer.from(env().JWT_SECRET, 'utf8');
}

export function hashOtp(code: string): string {
  return createHmac('sha256', pepper()).update(code, 'utf8').digest('hex');
}

/** Constant-time compare of two hex digests of equal length. */
export function otpMatches(code: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashOtp(code), 'hex');
  let stored: Buffer;
  try {
    stored = Buffer.from(storedHash, 'hex');
  } catch {
    return false;
  }
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

/** Cryptographically random 6-digit code, zero-padded. */
export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export type SendGate = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Rate-limit code sends: 1/minute and 5/hour per user.
 *
 * Counted from OtpCode rows rather than an in-memory bucket so the limit
 * survives restarts and works across multiple app instances behind a proxy.
 */
export async function checkSendRate(userId: string): Promise<SendGate> {
  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000);

  const recent = await prisma.otpCode.findMany({
    where: { userId, createdAt: { gte: hourAgo } },
    select: { createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  const newest = recent[0];
  if (newest) {
    const sinceLast = now - newest.createdAt.getTime();
    if (sinceLast < 60_000) {
      return { allowed: false, retryAfterSeconds: Math.ceil((60_000 - sinceLast) / 1000) };
    }
  }

  if (recent.length >= SEND_LIMIT_PER_HOUR) {
    const oldest = recent[recent.length - 1];
    const resetsAt = (oldest?.createdAt.getTime() ?? now) + 60 * 60 * 1000;
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((resetsAt - now) / 1000)),
    };
  }

  // Referenced so the intent of the per-minute rule is greppable.
  void SEND_LIMIT_PER_MINUTE;
  return { allowed: true };
}

/**
 * Issue a new code, invalidating any outstanding codes of the same purpose so
 * only the most recent email works.
 */
export async function issueOtp(userId: string, purpose: OtpPurpose): Promise<string> {
  const code = generateOtp();
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  await prisma.$transaction([
    prisma.otpCode.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    prisma.otpCode.create({
      data: { userId, purpose, codeHash: hashOtp(code), expiresAt },
    }),
  ]);

  return code;
}

export type OtpVerdict =
  | { ok: true }
  | { ok: false; reason: 'no_code' | 'expired' | 'too_many_attempts' | 'mismatch' };

/**
 * Verify and consume a code. Wrong guesses increment `attempts`; the code dies
 * permanently at OTP_MAX_ATTEMPTS.
 */
export async function consumeOtp(
  userId: string,
  purpose: OtpPurpose,
  code: string,
): Promise<OtpVerdict> {
  const record = await prisma.otpCode.findFirst({
    where: { userId, purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (!record) return { ok: false, reason: 'no_code' };

  if (record.expiresAt.getTime() < Date.now()) {
    await prisma.otpCode.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });
    return { ok: false, reason: 'expired' };
  }

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    await prisma.otpCode.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });
    return { ok: false, reason: 'too_many_attempts' };
  }

  if (!otpMatches(code, record.codeHash)) {
    const updated = await prisma.otpCode.update({
      where: { id: record.id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    if (updated.attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.otpCode.update({
        where: { id: record.id },
        data: { consumedAt: new Date() },
      });
      return { ok: false, reason: 'too_many_attempts' };
    }
    return { ok: false, reason: 'mismatch' };
  }

  await prisma.otpCode.update({
    where: { id: record.id },
    data: { consumedAt: new Date() },
  });
  return { ok: true };
}
