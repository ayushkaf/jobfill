import { authenticateExt } from '@/lib/ext/tokens';
import { extFail, preflight } from '@/lib/ext/cors';
import { prisma } from '@/lib/db';
import { draftSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * POST /api/ext/ai/draft — draft a free-text answer server-side.
 *
 * The Anthropic key never leaves the server. Phase 5 supplies the actual model
 * call; this handler currently validates, authenticates, and returns the
 * documented 400 when no key is configured.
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

  const parsed = draftSchema.safeParse(raw);
  if (!parsed.success) {
    return extFail(req, 400, parsed.error.issues[0]?.message ?? 'Invalid request.');
  }

  const user = await prisma.user.findUnique({
    where: { id: identity.userId },
    select: { anthropicKeyEnc: true },
  });

  if (!user?.anthropicKeyEnc) {
    return extFail(
      req,
      400,
      'AI drafting is not configured. Add an Anthropic API key in JobFill settings.',
    );
  }

  return extFail(req, 501, 'AI drafting arrives in Phase 5.');
}
