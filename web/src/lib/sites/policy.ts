import 'server-only';

import { prisma } from '@/lib/db';
import { getFlags } from '@/lib/admin/flags';
import { BUILTIN_HOSTS, normaliseHost } from '../../../shared/host.mjs';

/**
 * Is this user allowed to do anything on this host, and how much?
 *
 * ONE resolver, consulted by every acting route. The extension is told the
 * answer, but the extension is never the authority — a stale or modified
 * client must be stopped by the server on its next request, which is the same
 * pattern Phase 8 established for the `aiEnabled` kill switch.
 */

export type SiteMode = 'fill' | 'detect' | 'off';

export type SiteDenial =
  | 'site_unknown'
  | 'site_not_enabled'
  | 'site_not_verified'
  | 'site_banned';

export type SitePolicy = {
  host: string | null;
  mode: SiteMode;
  reason: SiteDenial | null;
  configVersion: number;
  overrides: Record<string, string>;
  aiEnabled: boolean;
};

const OFF = (reason: SiteDenial, host: string | null = null): SitePolicy => ({
  host,
  mode: 'off',
  reason,
  configVersion: 0,
  overrides: {},
  aiEnabled: false,
});

/**
 * Platform-wide bans, memoised briefly.
 *
 * A ban is an admin action against a domain and changes rarely, so 5s of
 * staleness is acceptable — the same trade `getFlags()` makes. The per-user
 * EnabledSite row is deliberately NOT cached: a user disabling a site must
 * stop the next request, not the next cache expiry, exactly as `guard.ts`
 * re-reads the admin role on every call.
 */
let banCache: { at: number; hosts: Set<string> } | null = null;

async function bannedHosts(): Promise<Set<string>> {
  if (banCache && Date.now() - banCache.at < 5_000) return banCache.hosts;
  const rows = await prisma.siteAdapterConfig.findMany({
    where: { status: 'disabled' },
    select: { host: true },
  });
  const hosts = new Set(rows.map((r) => r.host));
  banCache = { at: Date.now(), hosts };
  return hosts;
}

export function invalidateSitePolicyCache(): void {
  banCache = null;
}

/**
 * Resolve policy for one user on one host.
 *
 * Precedence, every branch failing CLOSED:
 *
 *   unparseable host            -> off / site_unknown
 *   platform ban                -> off / site_banned
 *   no row, and not a builtin   -> off / site_not_enabled
 *   row disabled                -> off / site_not_enabled
 *   row not yet verified        -> detect / site_not_verified
 *   otherwise                   -> fill
 *
 * A DATABASE ERROR RESOLVES TO `off`. This is deliberately the opposite of
 * `getFlags()`, which fails open so that a database blip cannot take AI
 * drafting down for everyone. The asymmetry is the point: failing open on a
 * feature flag degrades a convenience, whereas failing open here would let the
 * extension act on a site whose permission state is unknown.
 */
export async function resolveSitePolicy(
  userId: string,
  rawHost: string | null,
): Promise<SitePolicy> {
  const host = rawHost === null ? null : normaliseHost(rawHost);
  if (host === null) return OFF('site_unknown');

  try {
    const [banned, flags] = await Promise.all([bannedHosts(), getFlags()]);
    if (banned.has(host)) return OFF('site_banned', host);

    const [site, config] = await Promise.all([
      prisma.enabledSite.findUnique({
        where: { userId_host: { userId, host } },
        select: { status: true, verifiedAt: true },
      }),
      prisma.siteAdapterConfig.findUnique({
        where: { host },
        select: { overrides: true, version: true, status: true },
      }),
    ]);

    /**
     * A BUILTIN HOST WITH NO ROW RESOLVES TO `fill`.
     *
     * Without this, migration 4 turns SEEK off for 100% of the existing
     * install base with no user-reachable way to fix it:
     * `chrome.permissions.request` on an already-granted REQUIRED permission
     * resolves `true` without acquiring anything, so `permissions.onAdded`
     * never fires and the popup's Enable button cannot create the missing row.
     *
     * A row may still exist for a builtin — user disable and admin ban both
     * work on SEEK. It is only its ABSENCE that must not mean off.
     */
    const isBuiltin = (BUILTIN_HOSTS as readonly string[]).includes(host);

    if (!site && !isBuiltin) return OFF('site_not_enabled', host);
    if (site && site.status !== 'enabled') return OFF('site_not_enabled', host);

    let overrides: Record<string, string> = {};
    if (config?.overrides) {
      try {
        const parsed: unknown = JSON.parse(config.overrides);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          overrides = Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>)
              .filter(([, v]) => typeof v === 'string')
              .map(([k, v]) => [k, v as string]),
          );
        }
      } catch {
        // A malformed override blob is ignored, never fatal: the generic
        // adapter without overrides is a working adapter.
        overrides = {};
      }
    }

    const base = {
      host,
      configVersion: config?.version ?? 0,
      overrides,
      aiEnabled: flags.aiEnabled,
    };

    // Builtins with no row are treated as verified — they were verified by
    // shipping, and the user consented at install time.
    const verified = site ? site.verifiedAt !== null : isBuiltin;
    if (!verified) return { ...base, mode: 'detect', reason: 'site_not_verified' };

    return { ...base, mode: 'fill', reason: null };
  } catch {
    // See the comment above: unknown permission state means do nothing.
    return OFF('site_unknown', host);
  }
}

/**
 * Gate results are DESCRIPTIONS, not Responses.
 *
 * This module deliberately imports nothing from `next/*`. Returning a
 * NextResponse pulled the Next server runtime into the test bundle, which
 * then failed on `__dirname` under plain node — and, more importantly, made a
 * pure policy decision untestable without a request. The route turns a denial
 * into HTTP; the policy only decides.
 */
export type SiteGate =
  | { allowed: true }
  | { allowed: false; status: 403; code: SiteDenial; message: string };

const deny = (policy: SitePolicy): SiteGate => ({
  allowed: false,
  status: 403,
  code: policy.reason ?? 'site_unknown',
  message: denialMessage(policy.reason),
});

/** Denied unless the site may be FILLED. */
export function requireFillableSite(policy: SitePolicy): SiteGate {
  return policy.mode === 'fill' ? { allowed: true } : deny(policy);
}

/** Denied only when the site is fully off. Detect-mode sites pass this one. */
export function requireLiveSite(policy: SitePolicy): SiteGate {
  return policy.mode !== 'off' ? { allowed: true } : deny(policy);
}

function denialMessage(reason: SiteDenial | null): string {
  switch (reason) {
    case 'site_banned':
      return 'JobFill has been switched off for this site.';
    case 'site_not_verified':
      return 'Confirm the questions JobFill found on this site before it fills anything.';
    case 'site_not_enabled':
      return 'JobFill is not enabled on this site.';
    default:
      return 'JobFill cannot act on this page.';
  }
}
