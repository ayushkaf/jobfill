import 'server-only';

import { prisma } from '@/lib/db';
import { ownsProfile } from '@/lib/profiles';
import { extractKeywords, matchRule, parseKeywords, serialiseKeywords } from '@/lib/keywords';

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

  return prisma.answerRule.create({
    data: {
      profileId,
      keywords: serialiseKeywords(input.keywords),
      answer: input.answer,
      source: input.source ?? 'manual',
    },
  });
}

export async function updateRule(
  userId: string,
  ruleId: string,
  patch: { keywords?: string[]; answer?: string },
) {
  const rule = await prisma.answerRule.findFirst({
    where: { id: ruleId, profile: { userId } },
    select: { id: true },
  });
  if (!rule) return null;

  const data: Record<string, unknown> = {};
  if (patch.keywords) data.keywords = serialiseKeywords(patch.keywords);
  if (patch.answer !== undefined) data.answer = patch.answer;
  if (Object.keys(data).length === 0) return prisma.answerRule.findUnique({ where: { id: ruleId } });

  return prisma.answerRule.update({ where: { id: ruleId }, data });
}

export async function deleteRule(userId: string, ruleId: string): Promise<boolean> {
  const result = await prisma.answerRule.deleteMany({
    where: { id: ruleId, profile: { userId } },
  });
  return result.count > 0;
}

/**
 * Record a confirmed answer as a rule.
 *
 * If an existing rule already fires on this question, update it in place rather
 * than stacking a near-duplicate — otherwise the library fills with variants of
 * the same question and "longest keyword set wins" starts picking arbitrarily.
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

  if (hit) {
    const updated = await prisma.answerRule.update({
      where: { id: hit.id },
      data: { answer, source: 'learned' },
      select: { id: true, keywords: true, answer: true },
    });
    return { rule: updated, created: false };
  }

  const created = await prisma.answerRule.create({
    data: {
      profileId,
      keywords: serialiseKeywords(keywords),
      answer,
      source: 'learned',
    },
    select: { id: true, keywords: true, answer: true },
  });

  return { rule: created, created: true };
}

/** Bump usage counters after the extension reports which rules it applied. */
export async function recordRuleUsage(profileId: string, ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;
  await prisma.answerRule.updateMany({
    where: { id: { in: ruleIds }, profileId },
    data: { timesUsed: { increment: 1 } },
  });
}

export { parseKeywords };
