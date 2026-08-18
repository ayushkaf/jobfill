import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { getFlags } from '@/lib/admin/flags';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { resolveSitePolicy, requireFillableSite } from '@/lib/sites/policy';
import { getActiveProfile, ownsProfile } from '@/lib/profiles';
import { prisma } from '@/lib/db';
import { anthropicFor, completeText } from '@/lib/ai/client';
import { AI_DRAFT_NOTICE, DRAFT_SYSTEM_PROMPT, buildDraftPrompt } from '@/lib/ai/prompts';
import { parseKeywords } from '@/lib/keywords';
import { draftSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * POST /api/ext/ai/draft — draft a free-text answer server-side.
 *
 * The Anthropic key never leaves the server: the extension sends a question,
 * gets back prose. Drafts are always returned flagged for review — nothing here
 * is ever treated as a confirmed answer.
 */
export async function POST(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') {
    return extFail(req, 403, 'This JobFill account has been disabled. Contact support.');
  }
  const identity = auth.identity;

  const flags = await getFlags();
  if (!flags.aiEnabled) {
    return extFail(req, 403, 'AI drafting is temporarily switched off.', 'ai_disabled');
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return extFail(req, 400, 'Request body must be valid JSON.');
  }

  const parsed = draftSchema.safeParse(raw);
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
        ? 'AI drafting is not configured. Add an Anthropic API key in JobFill settings.'
        : 'Your saved Anthropic key could not be read. Re-enter it in JobFill settings.',
    );
  }

  // Resolve the profile, enforcing ownership on any explicit id.
  const profile = parsed.data.profileId
    ? (await ownsProfile(identity.userId, parsed.data.profileId))
      ? await prisma.profile.findUnique({
          where: { id: parsed.data.profileId },
          include: { answerRules: true },
        })
      : null
    : await getActiveProfile(identity.userId);

  if (!profile) return extFail(req, 404, 'Profile not found.');

  const result = await completeText({
    client: key.client,
    system: DRAFT_SYSTEM_PROMPT,
    prompt: buildDraftPrompt({
      question: parsed.data.question,
      jobTitle: profile.title,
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
    }),
  });

  if (!result.ok) return extFail(req, result.status, result.error);

  return extOk(req, {
    answer: result.text,
    source: 'ai',
    notice: AI_DRAFT_NOTICE,
    usage: { inputTokens: result.inputTokens, outputTokens: result.outputTokens },
  });
}
