import { z } from 'zod';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireAdminApi } from '@/lib/admin/guard';
import { setFlags } from '@/lib/admin/flags';
import { invalidateDashboardCache } from '@/lib/admin/aggregates';

export const runtime = 'nodejs';

const bodySchema = z.object({
  aiEnabled: z.boolean().optional(),
  registrationOpen: z.boolean().optional(),
  maintenanceBanner: z.string().max(500).optional(),
  announcementBody: z.string().max(500).optional(),
});

export async function POST(req: Request) {
  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ctx = await requireAdminApi();
    if (!ctx) return fail(404, 'Not found.');

    const flags = await setFlags({ actor: ctx.actor, patch: parsed.data });
    invalidateDashboardCache();

    return ok({ flags });
  } catch (err) {
    return serverError('admin.flags', err);
  }
}
