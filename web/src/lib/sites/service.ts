import 'server-only';

import { prisma } from '@/lib/db';
import { BUILTIN_HOSTS } from '../../../shared/host.mjs';
import { invalidateSitePolicyCache, resolveSitePolicy, type SiteMode } from './policy';
import { getFlags } from '@/lib/admin/flags';

export const ENGINE_VERSION = 1;
export const MAX_ENABLED_SITES = 50;
export const BUNDLE_TTL_SECONDS = 300;

export type BundleSite = {
  host: string;
  mode: SiteMode;
  builtin?: boolean;
  reason?: string;
  configVersion: number;
  overrides: Record<string, string>;
};

/**
 * The startup bundle.
 *
 * ALL rows, never a page. A `take` would cut off exactly the `mode:'off'`
 * entries most likely to be stale, so the ban for a site the user enabled
 * months ago would never be delivered. A host ABSENT from `sites` means off,
 * and the extension unregisters it.
 */
export async function siteBundle(userId: string): Promise<{
  policyVersion: number;
  ttlSeconds: number;
  engineVersion: number;
  aiEnabled: boolean;
  sites: BundleSite[];
}> {
  const [rows, cfg, flags] = await Promise.all([
    prisma.enabledSite.findMany({ where: { userId }, select: { host: true } }),
    prisma.appConfig.findUnique({
      where: { id: 'singleton' },
      select: { sitePolicyVersion: true },
    }),
    getFlags(),
  ]);

  const hosts = new Set<string>([...rows.map((r) => r.host), ...BUILTIN_HOSTS]);
  const sites: BundleSite[] = [];
  for (const host of hosts) {
    const p = await resolveSitePolicy(userId, host);
    sites.push({
      host,
      mode: p.mode,
      ...(BUILTIN_HOSTS.includes(host) ? { builtin: true } : {}),
      ...(p.reason ? { reason: p.reason } : {}),
      configVersion: p.configVersion,
      overrides: p.overrides,
    });
  }

  return {
    policyVersion: cfg?.sitePolicyVersion ?? 0,
    ttlSeconds: BUNDLE_TTL_SECONDS,
    engineVersion: ENGINE_VERSION,
    aiEnabled: flags.aiEnabled,
    sites,
  };
}

export type EnableResult =
  | { ok: true }
  | { ok: false; status: 403 | 409 | 429; code: string; message: string };

/**
 * Enable a host for one user.
 *
 * The 50-site cap is counted INSIDE the interactive transaction. A read-then-
 * write cap is racy: two concurrent enables both read 49 and both insert.
 */
export async function enableSite(userId: string, host: string): Promise<EnableResult> {
  const banned = await prisma.siteAdapterConfig.findUnique({
    where: { host },
    select: { status: true },
  });
  if (banned?.status === 'disabled') {
    return {
      ok: false,
      status: 403,
      code: 'site_banned',
      message: 'JobFill has been switched off for this site.',
    };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const count = await tx.enabledSite.count({ where: { userId, status: 'enabled' } });
      const existing = await tx.enabledSite.findUnique({
        where: { userId_host: { userId, host } },
        select: { id: true, status: true },
      });
      if (!existing && count >= MAX_ENABLED_SITES) throw new Error('site_limit');

      await tx.enabledSite.upsert({
        where: { userId_host: { userId, host } },
        create: { userId, host, status: 'enabled' },
        // verifiedAt is cleared on re-enable too, so disable/re-enable is not a
        // one-click way to skip the detection-only first run.
        update: { status: 'enabled', verifiedAt: null, disabledAt: null },
      });

      await tx.siteAdapterConfig.upsert({
        where: { host },
        create: { host, status: 'user-verified', overrides: '{}' },
        update: {},
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'site_limit') {
      return {
        ok: false,
        status: 409,
        code: 'site_limit',
        message: `You can enable at most ${MAX_ENABLED_SITES} sites.`,
      };
    }
    throw err;
  }

  return { ok: true };
}

/** Idempotent: 200 even with no row, or a retrying extension never unregisters. */
export async function disableSite(userId: string, host: string): Promise<void> {
  await prisma.enabledSite.updateMany({
    where: { userId, host },
    data: { status: 'disabled', disabledAt: new Date(), verifiedAt: null },
  });
  invalidateSitePolicyCache();
}

export async function verifySite(userId: string, host: string): Promise<boolean> {
  const res = await prisma.enabledSite.updateMany({
    where: { userId, host, status: 'enabled' },
    data: { verifiedAt: new Date(), verifiedEngine: ENGINE_VERSION },
  });
  if (res.count === 0) return false;
  await prisma.siteAdapterConfig.updateMany({
    where: { host },
    data: { verifiedUserCount: { increment: 1 } },
  });
  return true;
}
