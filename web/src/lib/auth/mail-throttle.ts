import 'server-only';

import { createHmac } from 'node:crypto';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';

/**
 * Throttle for notification mail that carries no OTP.
 *
 * The OTP throttle counts OtpCode rows, which is the correct key for codes and
 * useless for the "you already have an account" notice — that path issues no
 * code, so it was an unthrottled mail cannon: anyone could POST /register with
 * a victim's address on a loop and generate unlimited mail to them.
 *
 * Two deliberate choices:
 *
 *  - Keyed by an HMAC of the address, never the address itself. Otherwise this
 *    table becomes a durable list of every address anyone has ever probed.
 *  - Counted SEPARATELY from OtpCode. If spamming this consumed the OTP budget,
 *    an attacker could lock a victim out of receiving their own login codes —
 *    turning a mail-flood nuisance into a denial of service on the account.
 */

const LIMIT_PER_MINUTE = 1;
const LIMIT_PER_HOUR = 5;

export type MailKind = 'account-exists';

const hashEmail = (email: string): string =>
  createHmac('sha256', env().JWT_SECRET).update(email.trim().toLowerCase(), 'utf8').digest('hex');

/**
 * Reserve a send slot. Returns false when the caller must stay silent.
 *
 * Records the attempt only when it is allowed, so a blocked caller does not
 * extend its own lockout.
 */
export async function claimMailSlot(email: string, kind: MailKind): Promise<boolean> {
  const emailHash = hashEmail(email);
  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000);

  const recent = await prisma.mailThrottle.findMany({
    where: { emailHash, kind, createdAt: { gte: hourAgo } },
    select: { createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  const newest = recent[0];
  if (newest && now - newest.createdAt.getTime() < 60_000 / LIMIT_PER_MINUTE) return false;
  if (recent.length >= LIMIT_PER_HOUR) return false;

  await prisma.mailThrottle.create({ data: { emailHash, kind } });
  return true;
}

/** Housekeeping for the sweeper — rows older than an hour carry no signal. */
export const pruneMailThrottle = () =>
  prisma.mailThrottle.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
  });
