import { authenticateExt } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { prisma } from '@/lib/db';
import { getActiveProfile, ownsProfile } from '@/lib/profiles';
import { anthropicFor } from '@/lib/ai/client';
import { decide } from '@/lib/ai/decide';
import { parseKeywords } from '@/lib/keywords';
import { decideRequestSchema } from '@/lib/validation/decide';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * POST /api/ext/ai/decide — Layer 2 of the answer pipeline.
 *
 * ONE call decides every question left on a page. The extension has already run
 * Layer 1 (exact AnswerRules) and only sends what it could not answer, so
 * nothing here can override a confirmed rule.
 */
export async function POST(req: Request) {
  const identity = await authenticateExt(req);
  if (!identity) return extFail(req, 401, 'Invalid or missing API token.');

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return extFail(req, 400, 'Request body must be valid JSON.');
  }

  const parsed = decideRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return extFail(req, 400, parsed.error.issues[0]?.message ?? 'Invalid request.');
  }

  const key = await anthropicFor(identity.userId);
  if (!key.ok) {
    return extFail(
      req,
      400,
      key.reason === 'missing'
        ? 'AI answering is not configured. Add an Anthropic API key in JobFill settings.'
        : 'Your saved Anthropic key could not be read. Re-enter it in JobFill settings.',
    );
  }

  const profile = parsed.data.profileId
    ? (await ownsProfile(identity.userId, parsed.data.profileId))
      ? await prisma.profile.findUnique({
          where: { id: parsed.data.profileId },
          include: { answerRules: true },
        })
      : null
    : await getActiveProfile(identity.userId);

  if (!profile) return extFail(req, 404, 'Profile not found.');

  const result = await decide({
    client: key.client,
    profileId: profile.id,
    contextVersion: profile.aiContextVersion,
    profile: {
      name: profile.name,
      title: profile.title,
      firstName: profile.firstName,
      lastName: profile.lastName,
      suburb: profile.suburb,
      postcode: profile.postcode,
      workRights: profile.workRights,
      noticePeriod: profile.noticePeriod,
      expectedSalary: profile.expectedSalary,
      currentRole: profile.currentRole,
      skills: profile.skills,
      aiNotes: profile.aiNotes,
      writingSample: profile.writingSample,
    },
    rules: profile.answerRules.map((r) => ({
      keywords: parseKeywords(r.keywords),
      answer: r.answer,
    })),
    questions: parsed.data.questions,
    jobTitle: parsed.data.jobTitle,
    jobUrl: parsed.data.jobUrl,
    jobDescription: parsed.data.jobDescription,
  });

  if (!result.ok) return extFail(req, result.status, result.error);

  return extOk(req, {
    // `evidence` and `overrides` are deliberately not exposed: evidence is an
    // internal verification artefact, and overrides describe how far the server
    // had to distrust the model — useful in logs, noise on a job application.
    decisions: result.decisions.map((d) => ({
      id: d.id,
      answer: d.answer,
      confidence: d.confidence,
      reason: d.reason,
      source: d.source,
    })),
    usage: {
      cacheHits: result.stats.cacheHits,
      cacheMisses: result.stats.cacheMisses,
      decideCalls: result.stats.decideCalls,
      inputTokens: result.stats.inputTokens,
      outputTokens: result.stats.outputTokens,
      cacheReadInputTokens: result.stats.cacheReadInputTokens,
      cacheCreationInputTokens: result.stats.cacheCreationInputTokens,
      estimatedCostMicros: result.stats.estimatedCostMicros,
    },
  });
}
