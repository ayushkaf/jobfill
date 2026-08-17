import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { learnAnswer } from '@/lib/answer-rules';
import { getActiveProfile, ownsProfile } from '@/lib/profiles';
import { learnSchema } from '@/lib/validation/ext';
import { parseKeywords } from '@/lib/keywords';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * POST /api/ext/answers/learn
 *
 * The learning loop: an answer the human typed becomes a rule that fills the
 * same question instantly next time.
 */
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

  const parsed = learnSchema.safeParse(raw);
  if (!parsed.success) {
    return extFail(req, 400, parsed.error.issues[0]?.message ?? 'Invalid request.');
  }

  // An explicit profileId must still belong to the caller.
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

  const result = await learnAnswer(profileId, parsed.data.question, parsed.data.answer);
  if (!result) {
    return extFail(req, 400, 'Could not derive keywords from that question.');
  }

  return extOk(
    req,
    {
      rule: {
        id: result.rule.id,
        keywords: parseKeywords(result.rule.keywords),
        answer: result.rule.answer,
      },
      created: result.created,
    },
    { status: result.created ? 201 : 200 },
  );
}
