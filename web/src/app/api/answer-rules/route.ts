import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { createRule } from '@/lib/answer-rules';
import { createRuleSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const parsed = await readJson(req, createRuleSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const rule = await createRule(user.id, parsed.data.profileId, {
      keywords: parsed.data.keywords,
      answer: parsed.data.answer,
    });
    if (!rule) return fail(404, 'Profile not found.');

    return ok({ rule }, { status: 201 });
  } catch (err) {
    return serverError('rules.create', err);
  }
}
