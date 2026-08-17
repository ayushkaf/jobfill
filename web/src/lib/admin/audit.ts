import 'server-only';

import { createHmac } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';

/**
 * The audit trail. Append-only BY CONSTRUCTION, not by convention.
 *
 * Four independent layers, because any single one can be bypassed:
 *   1. This module is the only writer, and it exposes no update or delete.
 *   2. The exported Prisma client rejects update/delete on AuditLog at runtime
 *      (see lib/db.ts) — so even a direct `prisma.auditLog.delete(...)` throws.
 *   3. A database trigger blocks UPDATE and DELETE at the engine, which is the
 *      only layer that survives someone opening a SQL console.
 *   4. A test greps the repo for `auditLog.update|delete|upsert|...` and fails
 *      the build, so the mistake is caught before it ships.
 *
 * There is deliberately no retention sweep. Append-only means append-only.
 */

/** Every action that must leave a trace. Adding one is a deliberate act. */
export const AUDIT_ACTIONS = {
  // authentication / account state
  ADMIN_SIGNED_IN: 'admin.signed_in',
  USER_DISABLED: 'user.disabled',
  USER_ENABLED: 'user.enabled',
  USER_SESSIONS_REVOKED: 'user.sessions_revoked',
  USER_TOKEN_REVOKED: 'user.token_revoked',
  // roles
  ROLE_GRANTED: 'role.granted',
  ROLE_REVOKED: 'role.revoked',
  // reading
  USER_VIEWED: 'user.viewed',
  USER_SEARCHED: 'user.searched',
  SUPPORT_GRANT_OPENED: 'support.grant_opened',
  SUPPORT_GRANT_CLOSED: 'support.grant_closed',
  SUPPORT_FIELDS_READ: 'support.fields_read',
  // configuration
  FLAG_CHANGED: 'flag.changed',
  ANNOUNCEMENT_CHANGED: 'announcement.changed',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export type AuditActor = {
  userId: string | null;
  email: string;
  role: string;
};

export type AuditEntry = {
  actor: AuditActor;
  action: AuditAction;
  targetType: 'user' | 'token' | 'config' | 'grant' | 'search' | 'system';
  targetId?: string | null;
  /** A stable, non-content label — an email or an id, never profile free text. */
  targetLabel?: string | null;
  supportGrantId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
};

/**
 * Field separator for the sealed payload.
 *
 * Written as an escape on purpose. It is U+001F (unit separator), which is
 * invisible in an editor — spelled literally it looks identical to the empty
 * string, and a second implementation that "matched" by eye would silently
 * compute a different digest. It must never be a character that can appear in
 * a field, or two different rows could seal identically.
 *
 * `scripts/seed-admin.mjs` duplicates this value; the two must agree.
 */
export const SEAL_SEPARATOR = '\u001f';

/**
 * Seal a row so tampering is detectable even by someone with database access.
 * The key lives in the environment, not the database — a seal computed with a
 * key the attacker also holds proves nothing.
 */
function seal(entry: {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: string | null;
  createdAtIso: string;
}): string {
  return createHmac('sha256', env().JWT_SECRET)
    .update(
      [
        entry.actorEmail,
        entry.action,
        entry.targetType,
        entry.targetId ?? '',
        entry.metadata ?? '',
        entry.createdAtIso,
      ].join(SEAL_SEPARATOR),
      'utf8',
    )
    .digest('hex');
}

/**
 * Structural, not `PrismaClient`: the exported client is `$extends`-wrapped
 * (see lib/db.ts) and a transaction client is narrower still. Asking only for
 * the one method this module uses lets both satisfy it, and documents that
 * appending is genuinely all this needs.
 */
type Tx = {
  auditLog: {
    create(args: { data: Prisma.AuditLogUncheckedCreateInput }): Promise<unknown>;
  };
};

/**
 * Append one entry. Takes an optional transaction client so an action and its
 * audit record commit together — an action that succeeded without its log entry
 * is exactly the gap the trail exists to close.
 */
export async function auditAppend(entry: AuditEntry, tx: Tx = prisma): Promise<void> {
  const createdAt = new Date();
  const metadata = entry.metadata ? JSON.stringify(entry.metadata) : null;

  await tx.auditLog.create({
    data: {
      actorUserId: entry.actor.userId,
      actorEmail: entry.actor.email,
      actorRole: entry.actor.role,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      targetLabel: entry.targetLabel ?? null,
      supportGrantId: entry.supportGrantId ?? null,
      metadata,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent?.slice(0, 300) ?? null,
      createdAt,
      seal: seal({
        actorEmail: entry.actor.email,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        metadata,
        createdAtIso: createdAt.toISOString(),
      }),
    },
  });
}

export type AuditRow = {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetLabel: string | null;
  metadata: string | null;
  createdAt: Date;
  sealValid: boolean;
};

/** Read the trail, newest first, with each row's seal verified on the way out. */
export async function auditList(options: {
  limit?: number;
  action?: string;
  targetId?: string;
  actorUserId?: string;
} = {}): Promise<AuditRow[]> {
  const rows = await prisma.auditLog.findMany({
    where: {
      ...(options.action ? { action: options.action } : {}),
      ...(options.targetId ? { targetId: options.targetId } : {}),
      ...(options.actorUserId ? { actorUserId: options.actorUserId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: Math.min(options.limit ?? 100, 500),
  });

  return rows.map((r) => ({
    id: r.id,
    actorEmail: r.actorEmail,
    actorRole: r.actorRole,
    action: r.action,
    targetType: r.targetType,
    targetId: r.targetId,
    targetLabel: r.targetLabel,
    metadata: r.metadata,
    createdAt: r.createdAt,
    sealValid:
      r.seal ===
      seal({
        actorEmail: r.actorEmail,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: r.metadata,
        createdAtIso: r.createdAt.toISOString(),
      }),
  }));
}

/** How many rows fail seal verification — surfaced on the dashboard. */
export async function auditTamperCount(): Promise<number> {
  const rows = await auditList({ limit: 500 });
  return rows.filter((r) => !r.sealValid).length;
}
