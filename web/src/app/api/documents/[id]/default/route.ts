import { fail, ok, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { setDefaultDocument } from '@/lib/documents/service';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/documents/:id/default — one default per (profile, kind). */
export async function POST(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await setDefaultDocument(user.id, id))) return fail(404, 'Document not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('documents.setDefault', err);
  }
}
