import 'server-only';

import { createHmac } from 'node:crypto';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { dayKeyOf, narrowSiteDomain } from '@/lib/admin/daykey';
import { redactQuestionText } from '@/lib/admin/redact';
import { normaliseForCache, questionHash } from '@/lib/ai/cache-key';

/**
 * Everything that feeds the admin dashboard is written here.
 *
 * Two rules govern this module:
 *   - Nothing user-identifying reaches a cross-user table. QuestionStat has no
 *     userId, no profileId, no site and no answer; the only linkage is a
 *     per-question salted token that exists to count distinct users and is
 *     burned the moment a question crosses the anonymity floor.
 *   - Question text is REDACTED before it is hashed or stored. Some career
 *     portals interpolate the applicant's own name, email or phone into the
 *     question label, and that must never reach an admin-visible aggregate.
 */

/**
 * Anonymity floor. A question is only ever displayed once this many DISTINCT
 * STATS-ELIGIBLE users have been asked it.
 */
export const K_ANON = 5;

/**
 * Per-question salted linkage token.
 *
 * Salted with the question hash as well as the secret, so two rows for the same
 * user cannot be correlated into a per-user question list even by someone
 * holding the entire database.
 */
const seenToken = (userId: string, qHash: string): string =>
  createHmac('sha256', env().JWT_SECRET)
    .update(`qseen|${userId}|${qHash}`, 'utf8')
    .digest('hex')
    .slice(0, 32);

export type QuestionObservation = {
  text: string;
  kind: 'choice' | 'select' | 'freetext' | 'other';
  /** Which layer ended up answering it. Layer 3 is the strongest signal. */
  layer: 1 | 2 | 3;
};

/**
 * Record questions seen during one fill, for the cross-user goldmine panel.
 *
 * Called with the caller's userId only so the distinct-user counter can be
 * advanced; the id is hashed immediately and never stored in QuestionStat.
 */
export async function recordQuestions(params: {
  userId: string;
  statsEligible: boolean;
  observations: QuestionObservation[];
}): Promise<void> {
  // De-duplicate within the request: a page asking the same question twice is
  // one observation, and re-counting it would let one page inflate a counter.
  const byHash = new Map<string, { obs: QuestionObservation; redacted: ReturnType<typeof redactQuestionText> }>();

  for (const obs of params.observations) {
    const redacted = redactQuestionText(obs.text);
    if (!redacted.text) continue;

    // The hash is of the REDACTED form, so two applicants asked the "same"
    // question with their own names interpolated still collapse to one row.
    const hash = questionHash(redacted.text);
    if (!byHash.has(hash)) byHash.set(hash, { obs, redacted });
  }

  if (byHash.size === 0) return;

  await Promise.all(
    [...byHash.entries()].map(async ([hash, { obs, redacted }]) => {
      try {
        // Advance the distinct-user counter only for accounts an observer
        // cannot manufacture, and only the first time this user sees it.
        let firstTimeForUser = false;
        if (params.statsEligible) {
          const token = seenToken(params.userId, hash);
          const existing = await prisma.questionSeen.findUnique({
            where: { questionHash_userToken: { questionHash: hash, userToken: token } },
            select: { questionHash: true },
          });
          if (!existing) {
            await prisma.questionSeen.create({ data: { questionHash: hash, userToken: token } });
            firstTimeForUser = true;
          }
        }

        await prisma.questionStat.upsert({
          where: { questionHash: hash },
          create: {
            questionHash: hash,
            // Quarantined rows keep their COUNTERS but store no text at all,
            // so exclusion is a property of the row rather than a WHERE clause
            // a future query can forget.
            text: redacted.quarantined ? null : normaliseForCache(redacted.text).slice(0, 300),
            kind: obs.kind,
            quarantined: redacted.quarantined,
            occurrences: 1,
            layer2Count: obs.layer === 2 ? 1 : 0,
            layer3Count: obs.layer === 3 ? 1 : 0,
            distinctUsers: firstTimeForUser ? 1 : 0,
          },
          update: {
            occurrences: { increment: 1 },
            layer2Count: obs.layer === 2 ? { increment: 1 } : undefined,
            layer3Count: obs.layer === 3 ? { increment: 1 } : undefined,
            distinctUsers: firstTimeForUser ? { increment: 1 } : undefined,
            lastSeenAt: new Date(),
            // Once quarantined, always quarantined: a later clean sighting does
            // not make the earlier personal data safe to display.
            ...(redacted.quarantined ? { quarantined: true, text: null } : {}),
          },
        });
      } catch {
        // Analytics must never fail a fill.
      }
    }),
  );
}

/** Roll one fill session's AI spend into the per-user daily bucket. */
export async function recordAiUsage(params: {
  userId: string;
  dayKey: string;
  calls: number;
  cacheHits: number;
  cacheMisses: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  estimatedCostMicros: number;
}): Promise<void> {
  if (params.calls === 0 && params.cacheHits === 0) return;

  try {
    await prisma.aiUsageDaily.upsert({
      where: { dayKey_userId: { dayKey: params.dayKey, userId: params.userId } },
      create: {
        dayKey: params.dayKey,
        userId: params.userId,
        calls: params.calls,
        cacheHitQuestions: params.cacheHits,
        cacheMissQuestions: params.cacheMisses,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        cacheReadTokens: params.cacheReadTokens,
        cacheCreationTokens: params.cacheCreationTokens,
        estimatedCostMicros: params.estimatedCostMicros,
      },
      update: {
        calls: { increment: params.calls },
        cacheHitQuestions: { increment: params.cacheHits },
        cacheMissQuestions: { increment: params.cacheMisses },
        inputTokens: { increment: params.inputTokens },
        outputTokens: { increment: params.outputTokens },
        cacheReadTokens: { increment: params.cacheReadTokens },
        cacheCreationTokens: { increment: params.cacheCreationTokens },
        estimatedCostMicros: { increment: params.estimatedCostMicros },
      },
    });
  } catch {
    /* analytics never fails a fill */
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const ERROR_SOURCES = ['server', 'extension'] as const;
export const ERROR_KINDS = [
  'decide_parse',
  'decide_api',
  'fill_failure',
  'adapter_failure',
  'client_network',
] as const;

/**
 * Closed set. Anything outside it is stored as "unknown", so an extension
 * cannot turn the code column into a free-text exfiltration channel by sending
 * the user's answer as an error code.
 */
export const ERROR_CODES = [
  'parse_failed', 'schema_invalid', 'truncated', 'refusal',
  'rate_limited', 'auth_rejected', 'upstream_error', 'timeout',
  'no_options_match', 'control_missing', 'not_fillable',
  'network', 'unknown',
] as const;

export async function recordError(params: {
  source: (typeof ERROR_SOURCES)[number];
  kind: string;
  code: string;
  siteDomain?: string | null;
  userId?: string | null;
  extBuild?: number | null;
  timeZone?: string;
}): Promise<void> {
  const kind = (ERROR_KINDS as readonly string[]).includes(params.kind) ? params.kind : 'client_network';
  const code = (ERROR_CODES as readonly string[]).includes(params.code) ? params.code : 'unknown';
  const siteDomain = narrowSiteDomain(params.siteDomain);
  const dayKey = dayKeyOf(new Date(), params.timeZone ?? 'UTC');
  const userKey = params.userId ?? 'server';

  try {
    await prisma.errorEvent.upsert({
      where: {
        dayKey_userKey_kind_code_siteDomain: { dayKey, userKey, kind, code, siteDomain },
      },
      create: {
        source: params.source,
        kind,
        code,
        siteDomain,
        userId: params.userId ?? null,
        userKey,
        extBuild: params.extBuild ?? null,
        dayKey,
      },
      // A page failing 500 times is ONE row with count = 500.
      update: { count: { increment: 1 }, lastSeenAt: new Date() },
    });
  } catch {
    /* never fail a request because error reporting failed */
  }
}
