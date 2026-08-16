import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { deleteRule, updateRule } from '@/lib/answer-rules';
import { updateRuleSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const parsed = await readJson(req, updateRuleSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    const rule = await updateRule(user.id, id, parsed.data);
    if (!rule) return fail(404, 'Rule not found.');

    return ok({ rule });
  } catch (err) {
    return serverError('rules.update', err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await deleteRule(user.id, id))) return fail(404, 'Rule not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('rules.delete', err);
  }
}
