import { authenticateExtDetailed } from '@/lib/ext/tokens';
import { extFail, extOk, preflight } from '@/lib/ext/cors';
import { getActiveProfile } from '@/lib/profiles';
import { parseKeywords } from '@/lib/keywords';
import { prisma } from '@/lib/db';

export const runtime = 'nodejs';

export const OPTIONS = preflight;

/**
 * GET /api/ext/profile/active
 *
 * Everything the extension needs for one fill session, in a single round trip:
 * the profile fields, the full rule library, and document *labels* only —
 * never file contents.
 */
export async function GET(req: Request) {
  const auth = await authenticateExtDetailed(req);
  if (auth.kind === 'invalid') return extFail(req, 401, 'Invalid or missing API token.');
  if (auth.kind === 'disabled') {
    return extFail(req, 403, 'This JobFill account has been disabled. Contact support.');
  }
  const identity = auth.identity;

  const profile = await getActiveProfile(identity.userId);
  if (!profile) {
    return extFail(req, 404, 'No active profile. Choose one in the JobFill dashboard.');
  }

  const hasAiKey = await prisma.user
    .findUnique({ where: { id: identity.userId }, select: { anthropicKeyEnc: true } })
    .then((u) => Boolean(u?.anthropicKeyEnc));

  return extOk(req, {
    profile: {
      id: profile.id,
      name: profile.name,
      title: profile.title,
      firstName: profile.firstName,
      lastName: profile.lastName,
      phone: profile.phone,
      suburb: profile.suburb,
      postcode: profile.postcode,
      workRights: profile.workRights,
      noticePeriod: profile.noticePeriod,
      expectedSalary: profile.expectedSalary,
      currentRole: profile.currentRole,
      skills: profile.skills,
      aiNotes: profile.aiNotes,
    },
    // Named so the extension can say "Use: IT_Resume_2026.pdf". The file itself
    // is never sent — the human picks it from the job site's own resume picker.
    documents: profile.documents.map((d) => ({
      id: d.id,
      kind: d.kind,
      label: d.label,
      filename: d.filename,
      isDefault: d.isDefault,
    })),
    rules: profile.answerRules.map((r) => ({
      id: r.id,
      keywords: parseKeywords(r.keywords),
      answer: r.answer,
      source: r.source,
      timesUsed: r.timesUsed,
    })),
    capabilities: { aiDrafting: hasAiKey },
  });
}
