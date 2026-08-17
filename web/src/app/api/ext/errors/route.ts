import { z } from 'zod';
import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { ERROR_CODES, ERROR_KINDS, recordError } from '@/lib/admin/ingest';
import { getFlags } from '@/lib/admin/flags';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * POST /api/ext/errors — the extension reports a failure.
 *
 * Deliberately hostile to misuse. This endpoint accepts data from a content
 * script running on third-party pages, so it is the most obvious place for
 * scraped page content to leak into the admin console. Three defences:
 *
 *   1. There is no free-text field. Every value is snapped to a closed enum,
 *      and anything unrecognised becomes "unknown" rather than being stored.
 *   2. It requires a valid token, so it is not an anonymous spam sink.
 *   3. Rows coalesce on (day, user, kind, code, site), so a page failing in a
 *      loop produces one row with a counter, not a million rows.
 */
const bodySchema = z.object({
  kind: z.enum(ERROR_KINDS).catch('client_network'),
  code: z.enum(ERROR_CODES).catch('unknown'),
  // Narrowed server-side against a closed constant regardless of what arrives.
  siteDomain: z.string().max(120).optional().nullable(),
  extBuild: z.number().int().min(0).max(1_000_000).optional().nullable(),
});

export async function POST(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') {
    return extFail(req, 403, 'This JobFill account has been disabled. Contact support.');
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return extFail(req, 400, 'Request body must be valid JSON.');
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return extFail(req, 400, 'Invalid error report.');

  const flags = await getFlags();

  await recordError({
    source: 'extension',
    kind: parsed.data.kind,
    code: parsed.data.code,
    siteDomain: parsed.data.siteDomain,
    userId: auth.identity.userId,
    extBuild: parsed.data.extBuild,
    timeZone: flags.dayKeyTz,
  });

  // 202: recorded, nothing to say. The extension must never change behaviour
  // based on whether reporting succeeded.
  return extOk(req, { ok: true }, { status: 202 });
}
