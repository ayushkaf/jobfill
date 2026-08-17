import 'server-only';

import { SEAL_SEPARATOR, rowToMaterial } from '../../../shared/seal-core.mjs';
import type { SealMaterialV1 } from '../../../shared/seal-core.mjs';
import { sealKeyRing, sealRow, verifySealedRow, type SealStatus } from './seal';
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
  // integrity
  AUDIT_RESEALED: 'audit.resealed',
  // sites
  SITE_PROMOTED: 'site.promoted',
  SITE_DEMOTED: 'site.demoted',
  SITE_BANNED: 'site.banned',
  SITE_UNBANNED: 'site.unbanned',
  SITE_CONFIG_EDITED: 'site.config_edited',
  SITE_FEEDBACK_VIEWED: 'site.feedback_viewed',
  SITE_FEEDBACK_ACTIONED: 'site.feedback_actioned',
  SITE_FEEDBACK_DISMISSED: 'site.feedback_dismissed',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export type AuditActor = {
  userId: string | null;
  email: string;
  role: string;
  /**
   * Optional request provenance, carried on the actor so it threads through
   * every existing call site (roles.ts, support.ts, lens.ts) without each of
   * them growing two more parameters. Only ever populated by auditIp(), which
   * returns null unless the request provably came through the trusted proxy.
   */
  ip?: string | null;
  userAgent?: string | null;
};

export type AuditEntry = {
  actor: AuditActor;
  action: AuditAction;
  targetType: 'user' | 'token' | 'config' | 'grant' | 'search' | 'system' | 'auditLog' | 'site';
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
 * There is now exactly ONE implementation, in `seal.mjs`. It is plain ESM so
 * that standalone scripts (seed-admin, audit-reseal) import the same bytes
 * rather than re-deriving them; the previous hand-copied duplicate disagreed
 * on this very character and silently produced unverifiable rows.
 */
export { SEAL_SEPARATOR };

/**
 * Seal a row so tampering is detectable even by someone with database access.
 *
 * Keyed with AUDIT_SEAL_SECRET, deliberately NOT JWT_SECRET. Those two have
 * opposite rotation profiles: the session secret should be rotatable at any
 * time, and especially during an incident — which is exactly when the audit
 * trail must keep verifying. Sharing one key made "rotate sessions" and
 * "destroy audit integrity" the same operation.
 */
// Sealing itself lives in ./seal.ts (key ring) over shared/seal-core.mjs
// (cryptography). Nothing in this file computes an HMAC.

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
      ip: entry.ip ?? entry.actor.ip ?? null,
      userAgent: (entry.userAgent ?? entry.actor.userAgent)?.slice(0, 300) ?? null,
      createdAt,
      // Spread, so seal / sealKeyId / sealVersion always travel together. A
      // row carrying a seal without the id of the key that made it is
      // unverifiable after the first rotation.
      ...sealRow({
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

/**
 * Has the one-time re-seal finished?
 *
 * Read from AppConfig.auditResealedAt rather than by looking for the
 * 'audit.resealed' attestation row: a crash between the final batch and the
 * attestation would leave correct data with no attestation, and treating that
 * as "not finished" is the wrong answer in the wrong direction.
 *
 * Memoised for 60s — it is consulted once per audit page render and changes
 * at most once in the lifetime of an install.
 */
let backfillCache: { value: boolean; at: number } | null = null;
async function isBackfillComplete(): Promise<boolean> {
  if (backfillCache && Date.now() - backfillCache.at < 60_000) return backfillCache.value;
  const cfg = await prisma.appConfig.findUnique({
    where: { id: 'singleton' },
    select: { auditResealedAt: true },
  });
  const value = cfg?.auditResealedAt != null;
  backfillCache = { value, at: Date.now() };
  return value;
}

export type AuditSealSummary = {
  total: number;
  valid: number;
  invalid: number;
  unknownKey: number;
  needsMigration: number;
  byKeyId: Array<{ sealKeyId: string; count: number }>;
  currentKeyId: string;
  rolloutOpen: boolean;
  backfillComplete: boolean;
};

/**
 * Whole-table seal census.
 *
 * byKeyId is a groupBy served by the sealKeyId index and costs zero HMACs. The
 * status counts need one HMAC per row, so they come from a keyset-paginated
 * scan memoised for 60s. An HMAC over ~200 bytes is about a microsecond, so
 * 100k rows is ~0.1s once a minute on a page nobody loads in a loop.
 */
let summaryCache: { value: AuditSealSummary; at: number } | null = null;

export async function auditSealSummary(): Promise<AuditSealSummary> {
  if (summaryCache && Date.now() - summaryCache.at < 60_000) return summaryCache.value;

  const ring = sealKeyRing();
  const backfillComplete = await isBackfillComplete();

  const grouped = await prisma.auditLog.groupBy({
    by: ['sealKeyId'],
    _count: { _all: true },
  });

  const counts = { valid: 0, invalid: 0, unknownKey: 0, needsMigration: 0 };
  let total = 0;
  let cursor: string | undefined;

  for (;;) {
    const page: Array<{
      id: string;
      actorEmail: string;
      action: string;
      targetType: string;
      targetId: string | null;
      metadata: string | null;
      createdAt: Date;
      seal: string;
      sealKeyId: string;
      sealVersion: number;
    }> = await prisma.auditLog.findMany({
      take: 1000,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
      select: {
        id: true, actorEmail: true, action: true, targetType: true, targetId: true,
        metadata: true, createdAt: true, seal: true, sealKeyId: true, sealVersion: true,
      },
    });
    if (page.length === 0) break;

    for (const r of page) {
      total++;
      const status = verifySealedRow(ring, backfillComplete, {
        ...rowToMaterial(r),
        seal: r.seal,
        sealKeyId: r.sealKeyId,
        sealVersion: r.sealVersion,
      });
      if (status === 'valid') counts.valid++;
      else if (status === 'invalid') counts.invalid++;
      else if (status === 'needs-migration') counts.needsMigration++;
      else counts.unknownKey++;
    }

    const last = page[page.length - 1];
    if (!last) break;
    cursor = last.id;
    if (page.length < 1000) break;
  }

  const value: AuditSealSummary = {
    total,
    ...counts,
    byKeyId: grouped
      .map((g) => ({ sealKeyId: g.sealKeyId, count: g._count._all }))
      .sort((a, b) => b.count - a.count),
    currentKeyId: ring.current.id,
    rolloutOpen: ring.rolloutOpen,
    backfillComplete,
  };
  summaryCache = { value, at: Date.now() };
  return value;
}

/** Drop the memoised census — called by audit:reseal after it writes. */
export function invalidateSealCaches(): void {
  summaryCache = null;
  backfillCache = null;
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
  sealKeyId: string;
  sealStatus: SealStatus;
  /** Kept so callers that only care "is this row trustworthy" read naturally. */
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

  const ring = sealKeyRing();
  const backfillComplete = await isBackfillComplete();

  return rows.map((r) => {
    const status = verifySealedRow(ring, backfillComplete, {
      ...rowToMaterial(r),
      seal: r.seal,
      sealKeyId: r.sealKeyId,
      sealVersion: r.sealVersion,
    });
    return {
      id: r.id,
      actorEmail: r.actorEmail,
      actorRole: r.actorRole,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      targetLabel: r.targetLabel,
      metadata: r.metadata,
      createdAt: r.createdAt,
      sealKeyId: r.sealKeyId,
      sealStatus: status,
      sealValid: status === 'valid',
    };
  });
}

/**
 * How many rows fail verification — the dashboard alarm.
 *
 * Deliberately NOT derived from auditList(). That caps at 500 rows and the
 * oldest rows are the ones most likely to be bad, so a table of any size would
 * report zero: a permanently green light measuring nothing.
 *
 * 'unknown-key' counts as tampered. It has to: migration 3 narrows the UPDATE
 * trigger to permit rewriting (seal, sealKeyId), which means an attacker with
 * database access can set every row's sealKeyId to 16 random hex characters. If
 * that read as merely "unrecognised" the alarm would go to zero using exactly
 * the write the backfill needs. It is suppressed only while a verify-only slot
 * is configured — a declared rotation window that an operator opted into.
 *
 * 'needs-migration' never counts: those rows are honestly unmigrated.
 */
export async function auditTamperCount(): Promise<number> {
  const s = await auditSealSummary();
  return s.invalid + (s.rolloutOpen ? 0 : s.unknownKey);
}
