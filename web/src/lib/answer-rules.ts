import 'server-only';

import { prisma } from '@/lib/db';
import { ownsProfile } from '@/lib/profiles';
import { extractKeywords, matchRule, parseKeywords, serialiseKeywords } from '@/lib/keywords';

/**
 * Retires every cached AI decision for a profile.
 *
 * Any change to the rule library changes what the decision engine would
 * conclude, so cached decisions computed under the old library must not be
 * served. Returned as a Prisma promise so callers can run it inside the same
 * transaction as the write that caused it — that closes the race where an
 * in-flight /decide call writes a row derived from the pre-change context.
 *
 * Deliberately NOT called by recordRuleUsage(): timesUsed changes a counter,
 * not prompt content, and it fires on every single fill.
 */
const bumpContext = (profileId: string) =>
  prisma.profile.update({
    where: { id: profileId },
    data: { aiContextVersion: { increment: 1 } },
  });

export async function listRules(profileId: string) {
  return prisma.answerRule.findMany({
    where: { profileId },
    orderBy: [{ timesUsed: 'desc' }, { updatedAt: 'desc' }],
  });
}

export async function createRule(
  userId: string,
  profileId: string,
  input: { keywords: string[]; answer: string; source?: 'manual' | 'learned' },
) {
  if (!(await ownsProfile(userId, profileId))) return null;

  const [rule] = await prisma.$transaction([
    prisma.answerRule.create({
      data: {
        profileId,
        keywords: serialiseKeywords(input.keywords),
        answer: input.answer,
        source: input.source ?? 'manual',
      },
    }),
    bumpContext(profileId),
  ]);

  return rule;
}

export async function updateRule(
  userId: string,
  ruleId: string,
  patch: { keywords?: string[]; answer?: string },
) {
  const rule = await prisma.answerRule.findFirst({
    where: { id: ruleId, profile: { userId } },
    select: { id: true, profileId: true },
  });
  if (!rule) return null;

  const data: Record<string, unknown> = {};
  if (patch.keywords) data.keywords = serialiseKeywords(patch.keywords);
  if (patch.answer !== undefined) data.answer = patch.answer;
  if (Object.keys(data).length === 0) return prisma.answerRule.findUnique({ where: { id: ruleId } });

  const [updated] = await prisma.$transaction([
    prisma.answerRule.update({ where: { id: ruleId }, data }),
    bumpContext(rule.profileId),
  ]);

  return updated;
}

export async function deleteRule(userId: string, ruleId: string): Promise<boolean> {
  const rule = await prisma.answerRule.findFirst({
    where: { id: ruleId, profile: { userId } },
    select: { id: true, profileId: true },
  });
  if (!rule) return false;

  await prisma.$transaction([
    prisma.answerRule.delete({ where: { id: rule.id } }),
    bumpContext(rule.profileId),
  ]);

  return true;
}

/**
 * Record a confirmed answer as a rule.
 *
 * If an existing rule already fires on this question, update it in place rather
 * than stacking a near-duplicate — otherwise the library fills with variants of
 * the same question and "longest keyword set wins" starts picking arbitrarily.
 *
 * Also hard-deletes any cached AI decision for this question, across ALL option
 * sets. If the engine got this question wrong once, its answer to the same
 * question phrased with a different option list is equally suspect. Layer 1 now
 * answers it for free forever, which is the entire point of the loop.
 */
export async function learnAnswer(
  profileId: string,
  question: string,
  answer: string,
): Promise<{ rule: { id: string; keywords: string; answer: string }; created: boolean } | null> {
  const keywords = extractKeywords(question);
  if (keywords.length === 0) return null;

  const existing = await prisma.answerRule.findMany({
    where: { profileId },
    select: { id: true, keywords: true, answer: true },
  });

  const hit = matchRule(question, existing);

  // Imported lazily to keep the keyword module free of server-only imports.
  const { questionHash } = await import('@/lib/ai/cache-key');

  if (hit) {
    const [updated] = await prisma.$transaction([
      prisma.answerRule.update({
        where: { id: hit.id },
        data: { answer, source: 'learned' },
        select: { id: true, keywords: true, answer: true },
      }),
      prisma.decisionCache.deleteMany({
        where: { profileId, questionHash: questionHash(question) },
      }),
      bumpContext(profileId),
    ]);
    return { rule: updated, created: false };
  }

  const [created] = await prisma.$transaction([
    prisma.answerRule.create({
      data: {
        profileId,
        keywords: serialiseKeywords(keywords),
        answer,
        source: 'learned',
      },
      select: { id: true, keywords: true, answer: true },
    }),
    prisma.decisionCache.deleteMany({
      where: { profileId, questionHash: questionHash(question) },
    }),
    bumpContext(profileId),
  ]);

  return { rule: created, created: true };
}

/**
 * Bump usage counters after the extension reports which rules it applied.
 *
 * Deliberately does NOT bump aiContextVersion — see bumpContext above.
 */
export async function recordRuleUsage(profileId: string, ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;
  await prisma.answerRule.updateMany({
    where: { id: { in: ruleIds }, profileId },
    data: { timesUsed: { increment: 1 } },
  });
}

export { parseKeywords };
