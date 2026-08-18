import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { resolveSitePolicy, requireLiveSite } from '@/lib/sites/policy';
import { prisma } from '@/lib/db';
import { getActiveProfile, ownsProfile } from '@/lib/profiles';
import { recordRuleUsage } from '@/lib/answer-rules';
import { applicationLogSchema } from '@/lib/validation/ext';
import { dayKeyOf, siteDomainOf } from '@/lib/admin/daykey';
import { recordAiUsage } from '@/lib/admin/ingest';
import { getFlags } from '@/lib/admin/flags';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/** POST /api/ext/applications/log — record one fill session. */
export async function POST(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') {
    return extFail(req, 403, 'This JobFill account has been disabled. Contact support.');
  }
  const identity = auth.identity;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return extFail(req, 400, 'Request body must be valid JSON.');
  }

  const parsed = applicationLogSchema.safeParse(raw);
  if (!parsed.success) {
    return extFail(req, 400, parsed.error.issues[0]?.message ?? 'Invalid request.');
  }

  /**
   * Stage D3 — the site gate, enforced SERVER-side. Gated on requireLiveSite
   * rather than requireFillableSite: this endpoint records counters about a
   * finished pass and carries no page content, so a detection-only session is
   * still entitled to log one.
   */
  const policy = await resolveSitePolicy(identity.userId, parsed.data.host);
  const gate = requireLiveSite(policy);
  if (!gate.allowed) return extFail(req, gate.status, gate.message, gate.code);

  let profileId = parsed.data.profileId;
  if (profileId) {
    if (!(await ownsProfile(identity.userId, profileId))) {
      return extFail(req, 404, 'Profile not found.');
    }
  } else {
    const active = await getActiveProfile(identity.userId);
    if (!active) return extFail(req, 404, 'No active profile.');
    profileId = active.id;
  }

  const flags = await getFlags();
  const dayKey = dayKeyOf(new Date(), flags.dayKeyTz);
  const siteDomain = siteDomainOf(parsed.data.jobUrl, parsed.data.site);

  const log = await prisma.applicationLog.create({
    data: {
      profileId,
      // Denormalised so aggregates can fold by distinct USER without joining
      // through Profile on every dashboard render.
      userId: identity.userId,
      siteDomain,
      dayKey,
      site: parsed.data.site,
      jobTitle: parsed.data.jobTitle ?? null,
      jobUrl: parsed.data.jobUrl ?? null,
      filledCount: parsed.data.filledCount,
      reviewCount: parsed.data.reviewCount,
      layer1Count: parsed.data.layer1Count,
      layer2Count: parsed.data.layer2Count,
      layer3Count: parsed.data.layer3Count,
      cacheHits: parsed.data.cacheHits,
      cacheMisses: parsed.data.cacheMisses,
      decideCalls: parsed.data.decideCalls,
      inputTokens: parsed.data.inputTokens,
      outputTokens: parsed.data.outputTokens,
      cacheReadTokens: parsed.data.cacheReadTokens,
      cacheCreationTokens: parsed.data.cacheCreationTokens,
      estimatedCostMicros: parsed.data.estimatedCostMicros,
    },
    select: { id: true, createdAt: true },
  });

  await recordRuleUsage(profileId, parsed.data.usedRuleIds ?? []);

  // Analytics roll-up. Deliberately after the row the caller cares about, and
  // individually guarded inside, so a stats failure can never fail a fill.
  await recordAiUsage({
    userId: identity.userId,
    dayKey,
    calls: parsed.data.decideCalls,
    cacheHits: parsed.data.cacheHits,
    cacheMisses: parsed.data.cacheMisses,
    inputTokens: parsed.data.inputTokens,
    outputTokens: parsed.data.outputTokens,
    cacheReadTokens: parsed.data.cacheReadTokens,
    cacheCreationTokens: parsed.data.cacheCreationTokens,
    estimatedCostMicros: parsed.data.estimatedCostMicros,
  });

  return extOk(req, { log }, { status: 201 });
}
