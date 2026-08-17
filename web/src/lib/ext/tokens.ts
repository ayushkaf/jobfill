import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '@/lib/db';

/**
 * Extension API tokens.
 *
 * Session cookies are never exposed to the extension — it authenticates with
 * one of these Bearer tokens instead, so revoking extension access never means
 * signing the user out of the web app.
 *
 * Only the SHA-256 hash is stored. A plain digest is safe here (unlike for
 * passwords or 6-digit OTPs) because the token carries 256 bits of entropy,
 * leaving nothing to brute-force.
 */
const PREFIX = 'jf_';

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function createToken(userId: string, label: string) {
  const secret = `${PREFIX}${randomBytes(32).toString('base64url')}`;

  const record = await prisma.apiToken.create({
    data: { userId, label, tokenHash: hashToken(secret) },
    select: { id: true, label: true, createdAt: true },
  });

  // The only time the plaintext ever exists outside the caller's browser.
  return { ...record, token: secret };
}

export async function listTokens(userId: string) {
  return prisma.apiToken.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, label: true, createdAt: true, lastUsedAt: true },
  });
}

export async function revokeToken(userId: string, tokenId: string): Promise<boolean> {
  const result = await prisma.apiToken.updateMany({
    where: { id: tokenId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}

export type ExtIdentity = { userId: string; tokenId: string };

/**
 * Three-state result, not a boolean.
 *
 * A disabled account must be told apart from a bad token: a bad token is 401
 * ("who are you?"), a disabled account is 403 ("I know who you are, and no").
 * Collapsing them would make a disabled user's extension look like a pairing
 * problem and send them to regenerate a token that will never work.
 */
export type ExtAuth =
  | { kind: 'ok'; identity: ExtIdentity }
  | { kind: 'invalid' }
  | { kind: 'disabled' };

/**
 * Resolve a `Authorization: Bearer <token>` header to a user.
 * Returns null for anything invalid, revoked, or malformed.
 */
export async function authenticateExt(req: Request): Promise<ExtIdentity | null> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) return null;

  const presented = match[1].trim();
  if (!presented.startsWith(PREFIX)) return null;

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(presented) },
    select: { id: true, userId: true, revokedAt: true },
  });

  if (!record || record.revokedAt) return null;

  // Fire-and-forget: a failed bookkeeping write must not fail the request.
  void prisma.apiToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return { userId: record.userId, tokenId: record.id };
}

/**
 * As authenticateExt, but distinguishes a disabled account.
 *
 * The disabled check happens HERE, on every token lookup, which is what makes
 * disabling take effect on the account's next request rather than whenever its
 * token happens to expire.
 */
export async function authenticateExtDetailed(req: Request): Promise<ExtAuth> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) return { kind: 'invalid' };

  const presented = match[1].trim();
  if (!presented.startsWith(PREFIX)) return { kind: 'invalid' };

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash: hashToken(presented) },
    select: {
      id: true,
      userId: true,
      revokedAt: true,
      user: { select: { disabledAt: true } },
    },
  });

  if (!record || record.revokedAt) return { kind: 'invalid' };
  if (record.user.disabledAt) return { kind: 'disabled' };

  void prisma.apiToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return { kind: 'ok', identity: { userId: record.userId, tokenId: record.id } };
}
