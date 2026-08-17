import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { enableSiteSchema, disableSiteSchema, verifySiteSchema } from '@/lib/sites/schema';
import { enableSite, disableSite, verifySite, siteBundle } from '@/lib/sites/service';

export const runtime = 'nodejs';
export const OPTIONS = preflight;

/**
 * Site enablement.
 *
 * DISABLE IS A POST, not a DELETE. `lib/ext/cors.ts` allows GET, POST and
 * OPTIONS only, so a DELETE from a chrome-extension:// origin fails preflight
 * and the disable silently never runs — the worst possible failure mode for
 * the one control that turns the extension off. The action therefore lives in
 * the body rather than in the method.
 */
async function identify(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') {
    return { error: extFail(req, 401, 'Invalid or missing API token.') } as const;
  }
  if (auth.kind === 'disabled') {
    return { error: extFail(req, 403, 'This JobFill account has been disabled.') } as const;
  }
  return { identity: auth.identity } as const;
}

export async function GET(req: Request) {
  const who = await identify(req);
  if ('error' in who) return who.error;
  return extOk(req, await siteBundle(who.identity.userId));
}

export async function POST(req: Request) {
  const who = await identify(req);
  if ('error' in who) return who.error;
  const userId = who.identity.userId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return extFail(req, 400, 'Malformed request.');
  }

  const raw = (body ?? {}) as Record<string, unknown>;
  const action = raw.action;
  const rest: Record<string, unknown> = { ...raw };
  delete rest.action;

  if (action === 'disable') {
    const parsed = disableSiteSchema.safeParse(rest);
    if (!parsed.success) return extFail(req, 400, 'Not a usable https site.');
    await disableSite(userId, parsed.data.host);
    // Idempotent by design: 200 even when no row existed. If this 404'd, a
    // retrying extension would never reach the step that unregisters its
    // content script.
    return extOk(req, { disabled: true, host: parsed.data.host });
  }

  if (action === 'verify') {
    const parsed = verifySiteSchema.safeParse(rest);
    if (!parsed.success) return extFail(req, 400, 'Not a usable https site.');
    const ok = await verifySite(userId, parsed.data.host);
    if (!ok) return extFail(req, 409, 'That site is not enabled.', 'site_not_enabled');
    return extOk(req, { verified: true, host: parsed.data.host });
  }

  const parsed = enableSiteSchema.safeParse(rest);
  if (!parsed.success) return extFail(req, 400, 'Not a usable https site.');
  const res = await enableSite(userId, parsed.data.host);
  if (!res.ok) return extFail(req, res.status, res.message, res.code);
  return extOk(req, { enabled: true, host: parsed.data.host });
}
