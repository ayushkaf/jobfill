import 'server-only';

import { prisma } from '@/lib/db';
import { AUDIT_ACTIONS, auditAppend, type AuditActor } from '@/lib/admin/audit';
import { invalidateSitePolicyCache } from '@/lib/sites/policy';

/**
 * Admin site policy. The ONLY writer of SiteAdapterConfig.status and overrides.
 *
 * Every mutation takes the roleMutex first and bumps sitePolicyVersion in the
 * same transaction, so two admins acting at once serialise and every client
 * learns the policy moved. A user disabling their own site does NOT come
 * through here and must never bump that counter — it would let an
 * extension-token holder contend on the singleton row that carries roleMutex.
 */

export type SiteRow = {
  host: string;
  status: string;
  version: number;
  verifiedUserCount: number;
  openFeedback: number;
  updatedAt: Date;
};

export async function listSites(limit = 200): Promise<SiteRow[]> {
  const configs = await prisma.siteAdapterConfig.findMany({
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    take: limit,
  });
  const counts = await prisma.adapterFeedback.groupBy({
    by: ['host'],
    where: { status: 'open' },
    _count: { _all: true },
  });
  const byHost = new Map(counts.map((c) => [c.host, c._count._all]));

  return configs.map((c) => ({
    host: c.host,
    status: c.status,
    version: c.version,
    verifiedUserCount: c.verifiedUserCount,
    openFeedback: byHost.get(c.host) ?? 0,
    updatedAt: c.updatedAt,
  }));
}

/**
 * The feedback queue.
 *
 * `reporterUserId` is NEVER-tier and is not selected here — the queue exists to
 * fix adapters, and "who reported this page" links a named person to one
 * employer's application form.
 */
export async function listFeedback(limit = 100) {
  return prisma.adapterFeedback.findMany({
    where: { status: 'open' },
    orderBy: [{ occurrences: 'desc' }, { lastSeenAt: 'desc' }],
    take: limit,
    select: {
      id: true, host: true, kind: true, skeleton: true, sanitiserFlags: true,
      quarantined: true, occurrences: true, firstSeenAt: true, lastSeenAt: true,
    },
  });
}

async function policyWrite<T>(
  actor: AuditActor & { userId: string },
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
  host: string,
  metadata: Record<string, unknown>,
  mutate: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  const result = await prisma.$transaction(async (tx) => {
    await tx.appConfig.update({
      where: { id: 'singleton' },
      data: { roleMutex: { increment: 1 }, sitePolicyVersion: { increment: 1 } },
      select: { id: true },
    });
    const r = await mutate(tx);
    await auditAppend(
      { actor, action, targetType: 'site', targetId: host, targetLabel: host, metadata },
      tx as never,
    );
    return r;
  });
  invalidateSitePolicyCache();
  return result;
}

export async function promoteSite(
  actor: AuditActor & { userId: string },
  host: string,
): Promise<void> {
  await policyWrite(actor, AUDIT_ACTIONS.SITE_PROMOTED, host, { to: 'global' }, async (tx) => {
    await tx.siteAdapterConfig.update({
      where: { host },
      data: { status: 'global', promotedAt: new Date(), promotedByEmail: actor.email },
    });
  });
}

export async function demoteSite(
  actor: AuditActor & { userId: string },
  host: string,
  reason = 'manual',
): Promise<void> {
  await policyWrite(actor, AUDIT_ACTIONS.SITE_DEMOTED, host, { reason }, async (tx) => {
    await tx.siteAdapterConfig.update({
      where: { host },
      data: { status: 'user-verified', promotedAt: null },
    });
  });
}

export async function banSite(
  actor: AuditActor & { userId: string },
  host: string,
  reason: string,
): Promise<void> {
  await policyWrite(actor, AUDIT_ACTIONS.SITE_BANNED, host, { reason }, async (tx) => {
    await tx.siteAdapterConfig.upsert({
      where: { host },
      create: { host, status: 'disabled', disabledReason: reason, disabledByEmail: actor.email },
      update: { status: 'disabled', disabledReason: reason, disabledByEmail: actor.email },
    });
  });
}

export async function unbanSite(
  actor: AuditActor & { userId: string },
  host: string,
): Promise<void> {
  await policyWrite(actor, AUDIT_ACTIONS.SITE_UNBANNED, host, {}, async (tx) => {
    await tx.siteAdapterConfig.update({
      where: { host },
      data: { status: 'user-verified', disabledReason: null, disabledByEmail: null },
    });
  });
}

export async function setFeedbackStatus(
  actor: AuditActor & { userId: string },
  id: string,
  status: 'actioned' | 'dismissed',
): Promise<void> {
  const row = await prisma.adapterFeedback.findUnique({ where: { id }, select: { host: true } });
  if (!row) return;
  await prisma.adapterFeedback.update({ where: { id }, data: { status } });
  await auditAppend({
    actor,
    action:
      status === 'actioned'
        ? AUDIT_ACTIONS.SITE_FEEDBACK_ACTIONED
        : AUDIT_ACTIONS.SITE_FEEDBACK_DISMISSED,
    targetType: 'site',
    targetId: row.host,
    targetLabel: row.host,
    metadata: { feedbackId: id },
  });
}

/**
 * Audit the READ of the queue, even though every column is DEFAULT tier.
 *
 * Same reasoning as the support register: on a small install the strongest
 * realistic deterrent is that the other admin can see what you looked at.
 */
export async function auditQueueView(actor: AuditActor & { userId: string }): Promise<void> {
  await auditAppend({
    actor,
    action: AUDIT_ACTIONS.SITE_FEEDBACK_VIEWED,
    targetType: 'site',
    targetId: null,
    targetLabel: 'adapter queue',
  });
}
