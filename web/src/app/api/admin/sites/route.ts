import { z } from 'zod';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireAdminApi } from '@/lib/admin/guard';
import { banSite, demoteSite, promoteSite, setFeedbackStatus, unbanSite } from '@/lib/admin/sites';
import { hostField } from '@/lib/sites/schema';

export const runtime = 'nodejs';

const bodySchema = z.object({
  kind: z.enum(['promote', 'demote', 'ban', 'unban', 'feedback-actioned', 'feedback-dismissed']),
  host: hostField,
  feedbackId: z.string().max(64).optional(),
  reason: z.string().max(300).optional(),
});

export async function POST(req: Request) {
  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ctx = await requireAdminApi();
    // 404, not 403 — a non-admin should not learn this route exists.
    if (!ctx) return fail(404, 'Not found.');
    const actor = { ...ctx.actor, userId: ctx.actor.userId as string };
    const { kind, host, feedbackId, reason } = parsed.data;

    switch (kind) {
      case 'promote':
        await promoteSite(actor, host);
        break;
      case 'demote':
        await demoteSite(actor, host);
        break;
      case 'ban':
        await banSite(actor, host, reason ?? 'unspecified');
        break;
      case 'unban':
        await unbanSite(actor, host);
        break;
      case 'feedback-actioned':
      case 'feedback-dismissed':
        if (!feedbackId) return fail(400, 'Missing report id.');
        await setFeedbackStatus(actor, feedbackId, kind === 'feedback-actioned' ? 'actioned' : 'dismissed');
        break;
    }

    return ok({ done: true });
  } catch (err) {
    return serverError('admin/sites', err);
  }
}
