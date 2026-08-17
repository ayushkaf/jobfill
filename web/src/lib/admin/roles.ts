import 'server-only';

import { prisma } from '@/lib/db';
import { auditAppend, AUDIT_ACTIONS, type AuditActor } from '@/lib/admin/audit';

/**
 * Every write that can change a role or an enablement state goes through here,
 * and every one of them takes the same lock first.
 *
 * The lock matters: "there must always be at least one admin" is a
 * count-then-write invariant, and two admins demoting each other concurrently
 * would each count 2, each see the invariant satisfied, and both commit —
 * leaving zero admins and nobody able to fix it. Updating the AppConfig
 * singleton at the top of each transaction serialises them, so the second
 * transaction sees the first one's effect.
 */

export const ROLES = ['user', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** An admin who actually counts toward the floor: enabled and verified. */
const ACTIVE_ADMIN = {
  role: 'admin',
  disabledAt: null,
  emailVerifiedAt: { not: null },
} as const;

export type RoleResult =
  | { ok: true }
  | { ok: false; reason: 'not-found' | 'self' | 'last-admin' | 'unverified' | 'no-change' };

/**
 * Take the serialising lock. Every mutation below starts with this, so they
 * cannot interleave.
 */
const takeLock = () =>
  prisma.appConfig.update({
    where: { id: 'singleton' },
    data: { roleMutex: { increment: 1 } },
    select: { id: true },
  });

export async function setRole(params: {
  actor: AuditActor;
  targetUserId: string;
  role: Role;
}): Promise<RoleResult> {
  // An admin may never change their own role: it is the one operation where
  // the operator and the subject are the same person, and it is how you get a
  // system with no admins or an admin who cannot be removed.
  if (params.actor.userId === params.targetUserId) return { ok: false, reason: 'self' };

  return prisma.$transaction(async (tx) => {
    await tx.appConfig.update({
      where: { id: 'singleton' },
      data: { roleMutex: { increment: 1 } },
      select: { id: true },
    });

    const target = await tx.user.findUnique({
      where: { id: params.targetUserId },
      select: { id: true, email: true, role: true, emailVerifiedAt: true },
    });
    if (!target) return { ok: false, reason: 'not-found' as const };
    if (target.role === params.role) return { ok: false, reason: 'no-change' as const };

    // Promoting an account that has not proven control of its inbox would let
    // anyone who registers an address first inherit the role when the real
    // owner verifies.
    if (params.role === 'admin' && !target.emailVerifiedAt) {
      return { ok: false, reason: 'unverified' as const };
    }

    if (params.role === 'user') {
      const remaining = await tx.user.count({
        where: { ...ACTIVE_ADMIN, id: { not: target.id } },
      });
      if (remaining === 0) return { ok: false, reason: 'last-admin' as const };
    }

    await tx.user.update({ where: { id: target.id }, data: { role: params.role } });

    await auditAppend(
      {
        actor: params.actor,
        action: params.role === 'admin' ? AUDIT_ACTIONS.ROLE_GRANTED : AUDIT_ACTIONS.ROLE_REVOKED,
        targetType: 'user',
        targetId: target.id,
        targetLabel: target.email,
        metadata: { from: target.role, to: params.role },
      },
      tx,
    );

    return { ok: true as const };
  });
}

export async function setDisabled(params: {
  actor: AuditActor;
  targetUserId: string;
  disabled: boolean;
  reason?: string;
}): Promise<RoleResult> {
  if (params.actor.userId === params.targetUserId) return { ok: false, reason: 'self' };

  return prisma.$transaction(async (tx) => {
    await tx.appConfig.update({
      where: { id: 'singleton' },
      data: { roleMutex: { increment: 1 } },
      select: { id: true },
    });

    const target = await tx.user.findUnique({
      where: { id: params.targetUserId },
      select: { id: true, email: true, role: true, disabledAt: true },
    });
    if (!target) return { ok: false, reason: 'not-found' as const };
    if (Boolean(target.disabledAt) === params.disabled) return { ok: false, reason: 'no-change' as const };

    // Disabling an admin removes them from the floor, so it is subject to the
    // same last-admin rule as demotion.
    if (params.disabled && target.role === 'admin') {
      const remaining = await tx.user.count({
        where: { ...ACTIVE_ADMIN, id: { not: target.id } },
      });
      if (remaining === 0) return { ok: false, reason: 'last-admin' as const };
    }

    await tx.user.update({
      where: { id: target.id },
      data: params.disabled
        ? {
            disabledAt: new Date(),
            disabledReason: params.reason?.slice(0, 300) ?? null,
            disabledByUserId: params.actor.userId,
            // Revoke live sessions in the same write, so a disabled user is
            // logged out immediately rather than at the next cookie expiry.
            sessionEpoch: { increment: 1 },
          }
        : { disabledAt: null, disabledReason: null, disabledByUserId: null },
    });

    await auditAppend(
      {
        actor: params.actor,
        action: params.disabled ? AUDIT_ACTIONS.USER_DISABLED : AUDIT_ACTIONS.USER_ENABLED,
        targetType: 'user',
        targetId: target.id,
        targetLabel: target.email,
        metadata: params.reason ? { reason: params.reason.slice(0, 300) } : undefined,
      },
      tx,
    );

    return { ok: true as const };
  });
}

/** Force-logout: bump the epoch every outstanding JWT is compared against. */
export async function revokeSessions(params: {
  actor: AuditActor;
  targetUserId: string;
}): Promise<RoleResult> {
  const target = await prisma.user.findUnique({
    where: { id: params.targetUserId },
    select: { id: true, email: true },
  });
  if (!target) return { ok: false, reason: 'not-found' };

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: target.id },
      data: { sessionEpoch: { increment: 1 } },
    });
    await auditAppend(
      {
        actor: params.actor,
        action: AUDIT_ACTIONS.USER_SESSIONS_REVOKED,
        targetType: 'user',
        targetId: target.id,
        targetLabel: target.email,
      },
      tx,
    );
  });

  return { ok: true };
}

export async function revokeToken(params: {
  actor: AuditActor;
  tokenId: string;
}): Promise<RoleResult> {
  const token = await prisma.apiToken.findUnique({
    where: { id: params.tokenId },
    select: { id: true, userId: true, revokedAt: true, user: { select: { email: true } } },
  });
  if (!token) return { ok: false, reason: 'not-found' };
  if (token.revokedAt) return { ok: false, reason: 'no-change' };

  await prisma.$transaction(async (tx) => {
    await tx.apiToken.update({ where: { id: token.id }, data: { revokedAt: new Date() } });
    await auditAppend(
      {
        actor: params.actor,
        action: AUDIT_ACTIONS.USER_TOKEN_REVOKED,
        targetType: 'token',
        targetId: token.id,
        targetLabel: token.user.email,
      },
      tx,
    );
  });

  return { ok: true };
}

export const activeAdminCount = () => prisma.user.count({ where: ACTIVE_ADMIN });

export { takeLock };
