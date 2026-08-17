import 'server-only';

import { prisma } from '@/lib/db';
import { auditAppend, AUDIT_ACTIONS, type AuditActor } from '@/lib/admin/audit';

/**
 * Feature flags, read on the hot path.
 *
 * Cached in-process for a few seconds rather than read per request: /decide
 * consults `aiEnabled` on every call, and a database round trip there would tax
 * every fill. The TTL is short enough that flipping a kill switch takes effect
 * within seconds, and any write clears the cache in the writing process
 * immediately.
 */

export type Flags = {
  aiEnabled: boolean;
  registrationOpen: boolean;
  maintenanceBanner: string | null;
  announcementBody: string | null;
  announcementVersion: number;
  flagsVersion: number;
  dayKeyTz: string;
};

const TTL_MS = 5_000;

let cached: { at: number; flags: Flags } | null = null;

const DEFAULTS: Flags = {
  aiEnabled: true,
  registrationOpen: true,
  maintenanceBanner: null,
  announcementBody: null,
  announcementVersion: 0,
  flagsVersion: 0,
  dayKeyTz: 'UTC',
};

/** Ensure the singleton exists. Idempotent; safe to call from anywhere. */
export async function ensureAppConfig(): Promise<void> {
  await prisma.appConfig.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
  });
}

export async function getFlags(): Promise<Flags> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.flags;

  try {
    const row = await prisma.appConfig.findUnique({ where: { id: 'singleton' } });
    const flags: Flags = row
      ? {
          aiEnabled: row.aiEnabled,
          registrationOpen: row.registrationOpen,
          maintenanceBanner: row.maintenanceBanner,
          announcementBody: row.announcementBody,
          announcementVersion: row.announcementVersion,
          flagsVersion: row.flagsVersion,
          dayKeyTz: row.dayKeyTz,
        }
      : DEFAULTS;

    cached = { at: Date.now(), flags };
    return flags;
  } catch {
    // A flags read must never take the app down. Failing open on aiEnabled is
    // the right default: the alternative is that a transient DB blip silently
    // disables the product for everyone.
    return cached?.flags ?? DEFAULTS;
  }
}

export function invalidateFlagCache(): void {
  cached = null;
}

export type FlagPatch = Partial<
  Pick<Flags, 'aiEnabled' | 'registrationOpen' | 'maintenanceBanner' | 'announcementBody'>
>;

export async function setFlags(params: { actor: AuditActor; patch: FlagPatch }): Promise<Flags> {
  const before = await getFlags();

  const data: Record<string, unknown> = { flagsVersion: { increment: 1 } };
  if (params.patch.aiEnabled !== undefined) data.aiEnabled = params.patch.aiEnabled;
  if (params.patch.registrationOpen !== undefined) data.registrationOpen = params.patch.registrationOpen;
  if (params.patch.maintenanceBanner !== undefined) {
    data.maintenanceBanner = params.patch.maintenanceBanner?.slice(0, 500) || null;
  }
  // Changing the announcement body re-shows it to everyone whose watermark is
  // behind, so the version only moves when the text actually changes.
  if (params.patch.announcementBody !== undefined) {
    const next = params.patch.announcementBody?.slice(0, 500) || null;
    data.announcementBody = next;
    if (next !== before.announcementBody) data.announcementVersion = { increment: 1 };
  }

  await prisma.$transaction(async (tx) => {
    await tx.appConfig.update({ where: { id: 'singleton' }, data });
    await auditAppend(
      {
        actor: params.actor,
        action:
          params.patch.announcementBody !== undefined
            ? AUDIT_ACTIONS.ANNOUNCEMENT_CHANGED
            : AUDIT_ACTIONS.FLAG_CHANGED,
        targetType: 'config',
        targetId: 'singleton',
        metadata: Object.fromEntries(
          Object.entries(params.patch).map(([k, v]) => [
            k,
            typeof v === 'string' ? `${v.length} chars` : v,
          ]),
        ),
      },
      tx,
    );
  });

  invalidateFlagCache();
  return getFlags();
}
