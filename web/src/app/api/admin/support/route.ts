import { z } from 'zod';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { requireAdminApi } from '@/lib/admin/guard';
import { verifyUserPassword } from '@/lib/auth/password';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_FIELD_GROUPS,
  closeGrant,
  openGrant,
  type SupportCategory,
  type SupportFieldGroup,
} from '@/lib/admin/support';

export const runtime = 'nodejs';

const bodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('open'),
    subjectId: z.string().min(1).max(64),
    category: z.enum(SUPPORT_CATEGORIES as unknown as [SupportCategory, ...SupportCategory[]]),
    groups: z
      .array(
        z.enum(SUPPORT_FIELD_GROUPS as unknown as [SupportFieldGroup, ...SupportFieldGroup[]]),
      )
      .min(1)
      .max(SUPPORT_FIELD_GROUPS.length),
    reference: z.string().max(120).optional(),
    // Step-up re-authentication. See the comment on the check below.
    password: z.string().min(1).max(200),
  }),
  z.object({ kind: z.literal('close'), grantId: z.string().min(1).max(64) }),
]);

export async function POST(req: Request) {
  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const ctx = await requireAdminApi();
    // 404, not 403 — consistent with /api/admin/actions. A non-admin should not
    // learn that a support-access route exists at all.
    if (!ctx) return fail(404, 'Not found.');

    const actor = { ...ctx.actor, userId: ctx.actor.userId as string };

    if (parsed.data.kind === 'close') {
      const res = await closeGrant({ actor, grantId: parsed.data.grantId });
      return res.ok ? ok({ closed: true }) : fail(400, res.error ?? 'Could not close.');
    }

    /**
     * Step-up: re-enter the password, even though the session is already an
     * admin one.
     *
     * The realistic threat is not a stolen password — it is an unlocked laptop
     * belonging to a legitimate admin. A session cookie does not defend against
     * that; a fresh secret does. This is strictly ADDITIONAL to the existing
     * session check, never an alternative to it, so it cannot become a weaker
     * path in. A fresh OTP was rejected as the mechanism because it would make
     * inbox access sufficient to read user content.
     */
    // The hash is read inside the auth layer and never enters this module —
    // see verifyUserPassword. An admin route must not hold a password hash.
    if (!(await verifyUserPassword(actor.userId, parsed.data.password))) {
      // Deliberately not counted against the login lockout: an attacker must
      // already hold an admin session to reach this, and locking the account
      // here would let a walked-up attacker deny service to the real admin.
      return fail(403, 'Password incorrect.');
    }

    const res = await openGrant({
      actor,
      subjectUserId: parsed.data.subjectId,
      category: parsed.data.category,
      groups: parsed.data.groups,
      reference: parsed.data.reference ?? null,
    });

    if (!res.ok) return fail(400, res.error);
    return ok({
      grantId: res.grantId,
      expiresAt: res.expiresAt.toISOString(),
      notified: res.notified,
    });
  } catch (err) {
    return serverError('admin/support', err);
  }
}
