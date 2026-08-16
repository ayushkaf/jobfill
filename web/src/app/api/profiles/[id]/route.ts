import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { deleteProfile, getProfile, updateProfile } from '@/lib/profiles';
import { updateProfileSchema } from '@/lib/validation/profile';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    const profile = await getProfile(user.id, id);
    // 404 rather than 403 for someone else's id — do not confirm it exists.
    if (!profile) return fail(404, 'Profile not found.');

    return ok({ profile });
  } catch (err) {
    return serverError('profiles.get', err);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const parsed = await readJson(req, updateProfileSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    const profile = await updateProfile(user.id, id, parsed.data);
    if (!profile) return fail(404, 'Profile not found.');

    return ok({ profile });
  } catch (err) {
    return serverError('profiles.update', err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await deleteProfile(user.id, id))) return fail(404, 'Profile not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('profiles.delete', err);
  }
}
