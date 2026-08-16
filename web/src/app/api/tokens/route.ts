import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { createToken, listTokens } from '@/lib/ext/tokens';
import { createTokenSchema } from '@/lib/validation/ext';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');
    return ok({ tokens: await listTokens(user.id) });
  } catch (err) {
    return serverError('tokens.list', err);
  }
}

export async function POST(req: Request) {
  const parsed = await readJson(req, createTokenSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    // `token` is present in this response and nowhere else, ever again.
    const token = await createToken(user.id, parsed.data.label);
    return ok({ token }, { status: 201 });
  } catch (err) {
    return serverError('tokens.create', err);
  }
}
