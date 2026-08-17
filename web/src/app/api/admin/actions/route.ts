import { z } from 'zod';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireAdminApi, requestContext } from '@/lib/admin/guard';
import { revokeSessions, revokeToken, setDisabled, setRole, type RoleResult } from '@/lib/admin/roles';
import { invalidateDashboardCache } from '@/lib/admin/aggregates';

export const runtime = 'nodejs';

const bodySchema = z.object({
  kind: z.enum(['disable', 'enable', 'revoke-sessions', 'revoke-token', 'promote', 'demote']),
  targetId: z.string().min(1).max(64),
  reason: z.string().max(300).optional(),
});

const MESSAGES: Record<string, string> = {
  'not-found': 'That account no longer exists.',
  self: 'You cannot do that to your own account.',
  'last-admin': 'That would leave no admins. Promote someone else first.',
  unverified: 'That account has not verified its email address yet.',
  'no-change': 'Already in that state.',
};

export async function POST(req: Request) {
  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ctx = await requireAdminApi();
    // 404 rather than 403: a non-admin should not learn this route exists.
    if (!ctx) return fail(404, 'Not found.');

    // Recorded on the audit row rather than discarded. auditIp() already
    // refuses to return anything it cannot vouch for.
    const { ip, userAgent } = await requestContext();
    const actor = { ...ctx.actor, ip, userAgent };

    const { kind, targetId, reason } = parsed.data;

    let result: RoleResult;
    switch (kind) {
      case 'disable':
        result = await setDisabled({ actor, targetUserId: targetId, disabled: true, reason });
        break;
      case 'enable':
        result = await setDisabled({ actor, targetUserId: targetId, disabled: false });
        break;
      case 'revoke-sessions':
        result = await revokeSessions({ actor, targetUserId: targetId });
        break;
      case 'revoke-token':
        result = await revokeToken({ actor, tokenId: targetId });
        break;
      case 'promote':
        result = await setRole({ actor, targetUserId: targetId, role: 'admin' });
        break;
      case 'demote':
        result = await setRole({ actor, targetUserId: targetId, role: 'user' });
        break;
    }

    if (!result.ok) return fail(400, MESSAGES[result.reason] ?? 'That action was refused.');

    invalidateDashboardCache();
    return ok({ ok: true });
  } catch (err) {
    return serverError('admin.actions', err);
  }
}
