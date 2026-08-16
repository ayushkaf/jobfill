import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { createProfile, listProfiles } from '@/lib/profiles';
import { createProfileSchema } from '@/lib/validation/profile';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');
    return ok({ profiles: await listProfiles(user.id) });
  } catch (err) {
    return serverError('profiles.list', err);
  }
}

export async function POST(req: Request) {
  const parsed = await readJson(req, createProfileSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const profile = await createProfile(user.id, parsed.data);
    return ok({ profile }, { status: 201 });
  } catch (err) {
    return serverError('profiles.create', err);
  }
}
