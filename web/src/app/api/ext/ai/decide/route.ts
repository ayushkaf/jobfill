import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { getFlags } from '@/lib/admin/flags';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { resolveSitePolicy, requireFillableSite } from '@/lib/sites/policy';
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
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') {
    // 403, not 401: the token is fine, the account is not. Telling them to
    // re-pair would send them in circles.
    return extFail(req, 403, 'This JobFill account has been disabled. Contact support.');
  }
  const identity = auth.identity;

  // ADDITION 3 — the kill switch is only a kill switch if the SERVER enforces
  // it. Checked here, on every attempt, so flipping aiEnabled off takes effect
  // on the next /decide rather than whenever an extension next refreshes its
  // cached profile. The 403 carries a machine-readable code the extension
  // already knows how to degrade from (Layers 1 + 3, no error surfaced).
  const flags = await getFlags();
  if (!flags.aiEnabled) {
    return extFail(
      req,
      403,
      'AI answering is temporarily switched off. Your saved answers still work.',
      'ai_disabled',
    );
  }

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

  /**
   * Stage D3 — the site gate, enforced SERVER-side.
   *
   * The extension runs the same gate before it transmits, but a client-side
   * check is a courtesy, not a control: the caller holds an API token and can
   * send whatever it likes. This endpoint carries page content, so it is gated on
   * requireFillableSite — a detection-only pass must never reach it, which is
   * precisely the promise "detection-only gates transmission" makes.
   */
  const policy = await resolveSitePolicy(identity.userId, parsed.data.host);
  const gate = requireFillableSite(policy);
  if (!gate.allowed) return extFail(req, gate.status, gate.message, gate.code);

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
