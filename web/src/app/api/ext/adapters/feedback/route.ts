import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { prisma } from '@/lib/db';
import { resolveSitePolicy, requireLiveSite } from '@/lib/sites/policy';
import { feedbackSchema, MAX_FEEDBACK_BYTES } from '@/lib/sites/schema';
import { sanitiseSkeleton } from '@/lib/sites/skeleton';
import { dayKeyOf } from '@/lib/admin/daykey';

export const runtime = 'nodejs';
export const OPTIONS = preflight;

const DAILY_QUOTA = 10;

/**
 * Read a capped body.
 *
 * Next 15 app-router handlers do not cap `Request.json()` — `bodyParser
 * .sizeLimit` is a pages-API setting and does nothing here.
 *
 * An absent Content-Length is STREAMED and counted rather than refused: HTTP/2
 * need not send one, and this deployment is explicitly proxy-aware, so
 * refusing would turn every feedback POST behind a re-chunking proxy into an
 * unretryable 413 with no diagnostic.
 *
 * The result is discriminated so the route can tell "too big" (do not retry)
 * from "bad JSON" (a client bug worth surfacing). Collapsing both into one
 * null made every parse failure look like a size problem.
 */
async function readCappedJson(
  req: Request,
  max: number,
): Promise<{ kind: 'ok'; value: unknown } | { kind: 'too-large' } | { kind: 'bad-json' }> {
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) return { kind: 'too-large' };

  const reader = req.body?.getReader();
  if (!reader) return { kind: 'bad-json' };

  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return { kind: 'too-large' };
      }
      chunks.push(Buffer.from(value));
    }
  }

  try {
    return { kind: 'ok', value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { kind: 'bad-json' };
  }
}

/**
 * POST /api/ext/adapters/feedback
 *
 * Gated on requireLiveSite, NOT requireFillableSite. Report-wrong exists
 * precisely FOR the detection-only pass, which by definition runs while
 * verifiedAt is null — gating it on "fillable" would mean the feature could
 * never fire in the only state it was built for.
 */
export async function POST(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') return extFail(req, 403, 'This JobFill account has been disabled.');
  const userId = auth.identity.userId;

  const read = await readCappedJson(req, MAX_FEEDBACK_BYTES);
  if (read.kind === 'too-large') {
    return extFail(req, 413, 'That report is too large to send.', 'payload_too_large');
  }
  if (read.kind === 'bad-json') return extFail(req, 400, 'Malformed report.');

  const parsed = feedbackSchema.safeParse(read.value);
  if (!parsed.success) return extFail(req, 400, 'Malformed report.');
  const { host, kind, blocks } = parsed.data;

  const policy = await resolveSitePolicy(userId, host);
  const gate = requireLiveSite(policy);
  if (!gate.allowed) return extFail(req, gate.status, gate.message, gate.code);

  // Per-host daily quota, kept on the user's own row: it cannot be evaded by
  // re-enabling, and it does not contend on a global counter.
  const today = dayKeyOf(new Date());
  const site = await prisma.enabledSite.findUnique({
    where: { userId_host: { userId, host } },
    select: { id: true, feedbackDayKey: true, feedbackDayCount: true },
  });
  if (site) {
    const used = site.feedbackDayKey === today ? site.feedbackDayCount : 0;
    if (used >= DAILY_QUOTA) return extOk(req, { ok: true }, { status: 202 });
    await prisma.enabledSite.update({
      where: { id: site.id },
      data: { feedbackDayKey: today, feedbackDayCount: used + 1 },
    });
  }

  // THE SECOND LINE OF DEFENCE. The extension strips values before sending;
  // the server re-applies the same allow-list and the same Phase 8 redactor
  // regardless, because a server that trusts a client to have sanitised is not
  // sanitising. A tripwire quarantines the row and drops every string.
  const clean = sanitiseSkeleton(blocks);

  await prisma.adapterFeedback.upsert({
    where: { host_skeletonHash: { host, skeletonHash: clean.hash } },
    create: {
      host,
      reporterUserId: userId,
      kind,
      skeleton: JSON.stringify(clean.tree),
      skeletonHash: clean.hash,
      sanitiserFlags: clean.flags.join(','),
      quarantined: clean.quarantined,
    },
    update: { occurrences: { increment: 1 }, lastSeenAt: new Date() },
  });

  // Always 202, matching /api/ext/errors: a reporting channel must never
  // double as a way to probe what the server thinks of a page.
  return extOk(req, { ok: true }, { status: 202 });
}
