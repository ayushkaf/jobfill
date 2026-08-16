import { authenticateExt } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { prisma } from '@/lib/db';
import { getActiveProfile, ownsProfile } from '@/lib/profiles';
import { recordRuleUsage } from '@/lib/answer-rules';
import { applicationLogSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/** POST /api/ext/applications/log — record one fill session. */
export async function POST(req: Request) {
  const identity = await authenticateExt(req);
  if (!identity) return extFail(req, 401, 'Invalid or missing API token.');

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

  const log = await prisma.applicationLog.create({
    data: {
      profileId,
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

  return extOk(req, { log }, { status: 201 });
}
