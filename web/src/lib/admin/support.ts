import 'server-only';

import { prisma } from '@/lib/db';
import { AUDIT_ACTIONS, auditAppend, type AuditActor } from '@/lib/admin/audit';

/**
 * Support view — the ONE sanctioned path to a user's SUPPORT-tier content.
 *
 * The privacy constraint this module exists to enforce, stated plainly: the
 * admin role is an OPERATOR, not a reader. Every other admin surface shows
 * counts, bands, ordinals and timestamps. Nothing else in the codebase renders
 * a user's answer texts, profile free text or document names — and the boundary
 * test in test/admin.test.mjs fails the build if a new one appears.
 *
 * Three properties do the work here, and each is structural rather than
 * procedural. A rule an engineer must remember is not a control.
 *
 *   1. THE SUBJECT TRAVELS WITH THE CAPABILITY. Readers take a SupportLens and
 *      no user id. There is no argument in which to pass the wrong user, so a
 *      grant opened for A cannot read B. This is why no reader has a `userId`
 *      parameter, and why that must stay true.
 *
 *   2. THE AUDIT ROW IS COMMITTED BEFORE THE CAPABILITY EXISTS. openSupportLens
 *      writes the log inside a transaction and only then returns the lens.
 *      There is no interleaving in which a read happens and the row does not —
 *      not on a crash, not on a thrown reader, not on a browser that closed
 *      mid-request. "Log after read" would be a lie the first time a process
 *      died at the wrong moment.
 *
 *   3. IT CANNOT GO BULK. No function in this file accepts a list of subjects
 *      or returns more than one user's rows. There is deliberately no
 *      getUserSupport() omnibus: each reader is narrowed to one field group, so
 *      the audit row names exactly which groups were opened rather than "the
 *      user was viewed".
 *
 * NEVER-tier is absolute and unaffected by any grant: no document bytes, no
 * storagePath, no writingSample, no password hash, no encrypted key. There is
 * no readDocumentBytes() and there must never be one.
 */

/** Field groups a grant can cover. A grant carries only the groups it names. */
export type SupportFieldGroup =
  | 'profile.freetext'
  | 'answerRule.content'
  | 'decision.content'
  | 'document.naming'
  | 'application.job'
  | 'site.enabled';

export const SUPPORT_FIELD_GROUPS: readonly SupportFieldGroup[] = Object.freeze([
  'profile.freetext',
  'answerRule.content',
  'decision.content',
  'document.naming',
  'application.job',
  'site.enabled',
]);

/** Allow-listed reasons. A category, never free text — free text invites content. */
export const SUPPORT_CATEGORIES = Object.freeze([
  'user-reported-bug',
  'data-correction',
  'billing-dispute',
  'abuse-investigation',
  'legal-request',
] as const);
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const GRANT_TTL_MINUTES = 15;
export const MAX_GRANTS_PER_ADMIN_PER_HOUR = 3;

/**
 * The capability.
 *
 * `declare const LENS` gives it a unique symbol brand that no other module can
 * name, so a SupportLens cannot be built with an object literal — the only way
 * to obtain one is openSupportLens(), which audits. That is the entire
 * enforcement mechanism, and it is compile-time rather than a runtime check
 * somebody can forget to call.
 */
declare const LENS: unique symbol;

export type SupportLens<G extends SupportFieldGroup = SupportFieldGroup> = {
  readonly [LENS]: 'support';
  readonly groups: readonly G[];
  readonly adminId: string;
  readonly grantId: string;
  readonly subjectUserId: string;
  readonly subjectEmail: string;
  readonly expiresAt: Date;
};

export class SupportDenied extends Error {
  constructor(public readonly reason: string) {
    super(`support denied: ${reason}`);
  }
}

/**
 * Prisma selects, one per group. Total over SupportFieldGroup — the boundary
 * test iterates SUPPORT_FIELD_GROUPS and fails if a group has no entry, so a
 * new group cannot be added without deciding, explicitly, what it exposes.
 *
 * Every field here is SUPPORT tier in lens.ts. Nothing NEVER-tier appears, and
 * the same boundary test cross-checks that claim against the TIERS table
 * rather than trusting this comment.
 */
const GROUP_SELECT = Object.freeze({
  'profile.freetext': Object.freeze({
    id: true,
    name: true,
    workRights: true,
    expectedSalary: true,
    noticePeriod: true,
    skills: true,
    aiNotes: true,
  }),
  'answerRule.content': Object.freeze({
    id: true,
    keywords: true,
    answer: true,
    createdAt: true,
  }),
  'decision.content': Object.freeze({
    id: true,
    questionHash: true,
    answer: true,
    confidence: true,
    sensitivity: true,
    createdAt: true,
  }),
  'document.naming': Object.freeze({
    id: true,
    kind: true,
    filename: true,
    sizeBytes: true,
    createdAt: true,
  }),
  'site.enabled': Object.freeze({
    id: true,
    host: true,
    status: true,
    verifiedAt: true,
    createdAt: true,
  }),
  'application.job': Object.freeze({
    id: true,
    site: true,
    siteDomain: true,
    jobTitle: true,
    jobUrl: true,
    createdAt: true,
  }),
} satisfies Record<SupportFieldGroup, Record<string, true>>);

export const supportGroupSelect = (g: SupportFieldGroup): Record<string, true> =>
  GROUP_SELECT[g] as Record<string, true>;

/**
 * Strip query and fragment from a job URL.
 *
 * Tracking parameters routinely carry an applicant id or an email, so the raw
 * URL is more identifying than the page it points at. Support needs to know
 * WHICH job, not to replay the user's session.
 */
export function stripUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Exchange a grant id for a capability, or throw.
 *
 * Checks are ordered cheapest-first but all of them fail closed. Note that the
 * grant is re-read from the database on every call rather than trusted from a
 * cookie or a cached session: a grant revoked in another tab must stop working
 * on the very next read, exactly like the aiEnabled kill-switch.
 */
export async function openSupportLens<G extends SupportFieldGroup>(
  grantId: string,
  /**
   * The groups to open, or `null` for "exactly what this grant covers".
   *
   * A caller that names groups gets them checked against the grant and denied
   * if it asks for more — silent narrowing would make the audit row disagree
   * with what the operator believed they were doing. A caller that passes null
   * (the support page does) gets the grant's own set, so the page renders
   * precisely the sections that were authorised and nothing else.
   */
  requested: readonly G[] | null,
  actor: AuditActor & { userId: string },
): Promise<SupportLens<G>> {
  const grant = await prisma.supportGrant.findUnique({ where: { id: grantId } });

  if (!grant) throw new SupportDenied('unknown-grant');
  if (grant.adminUserId !== actor.userId) throw new SupportDenied('wrong-admin');
  if (grant.revokedAt) throw new SupportDenied('revoked');
  if (grant.expiresAt <= new Date()) throw new SupportDenied('expired');

  const covered = parseGroups(grant.privateNote);
  if (covered.length === 0) throw new SupportDenied('no-groups');

  const groups = (requested ?? covered) as readonly G[];
  const coveredSet = new Set<string>(covered);
  for (const g of groups) {
    if (!coveredSet.has(g)) throw new SupportDenied(`group-not-granted:${g}`);
  }

  // Committed BEFORE the capability exists. See (2) at the top of this file.
  await prisma.$transaction(async (tx) => {
    await auditAppend(
      {
        actor,
        action: AUDIT_ACTIONS.SUPPORT_FIELDS_READ,
        targetType: 'user',
        targetId: grant.subjectUserId,
        targetLabel: grant.subjectEmail,
        supportGrantId: grant.id,
        // WHICH groups were opened. Never the values read.
        metadata: { grantId: grant.id, groups: [...groups] },
      },
      tx as never,
    );
    await tx.supportGrant.update({
      where: { id: grant.id },
      data: { readCount: { increment: 1 } },
    });
  });

  return {
    groups,
    adminId: actor.userId,
    grantId: grant.id,
    subjectUserId: grant.subjectUserId,
    subjectEmail: grant.subjectEmail,
    expiresAt: grant.expiresAt,
  } as SupportLens<G>;
}

/** Groups are stored on the grant as a compact prefix of privateNote. */
const GROUPS_PREFIX = 'groups:';
export const encodeGroups = (groups: readonly SupportFieldGroup[]): string =>
  `${GROUPS_PREFIX}${groups.join(',')}`;
function parseGroups(note: string | null): SupportFieldGroup[] {
  if (!note?.startsWith(GROUPS_PREFIX)) return [];
  return note
    .slice(GROUPS_PREFIX.length)
    .split(',')
    .filter((g): g is SupportFieldGroup =>
      (SUPPORT_FIELD_GROUPS as readonly string[]).includes(g),
    );
}

// ---------------------------------------------------------------------------
// Readers. One per group. Each takes a lens and NO user id.
// ---------------------------------------------------------------------------

export async function readProfileFreetext(lens: SupportLens<'profile.freetext'>) {
  return prisma.profile.findMany({
    where: { userId: lens.subjectUserId },
    select: GROUP_SELECT['profile.freetext'],
    orderBy: { createdAt: 'asc' },
  });
}

export async function readAnswerRules(lens: SupportLens<'answerRule.content'>) {
  return prisma.answerRule.findMany({
    where: { profile: { userId: lens.subjectUserId } },
    select: GROUP_SELECT['answerRule.content'],
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export async function readDecisions(lens: SupportLens<'decision.content'>) {
  return prisma.decisionCache.findMany({
    where: { profile: { userId: lens.subjectUserId } },
    select: GROUP_SELECT['decision.content'],
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

/**
 * Document NAMING only — filename, kind, size. Never storagePath, never bytes.
 * There is no download route in or out of support view, by design.
 */
export async function readDocumentNaming(lens: SupportLens<'document.naming'>) {
  return prisma.document.findMany({
    // Document hangs off Profile, not User — so the subject is reached through
    // the relation. Same capability, one more hop.
    where: { profile: { userId: lens.subjectUserId } },
    select: GROUP_SELECT['document.naming'],
    orderBy: { createdAt: 'desc' },
  });
}

/** Which sites this user enabled. SUPPORT-tier: it is a list of employers. */
export async function readEnabledSites(lens: SupportLens<'site.enabled'>) {
  return prisma.enabledSite.findMany({
    where: { userId: lens.subjectUserId },
    select: GROUP_SELECT['site.enabled'],
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export async function readApplicationJobs(lens: SupportLens<'application.job'>) {
  const rows = await prisma.applicationLog.findMany({
    where: { userId: lens.subjectUserId },
    select: GROUP_SELECT['application.job'],
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  // Projection, not presentation: the caller never receives the raw URL.
  return rows.map((r) => ({ ...r, jobUrl: stripUrl(r.jobUrl as string | null) }));
}

// ---------------------------------------------------------------------------
// Grant lifecycle
// ---------------------------------------------------------------------------

export type OpenGrantResult =
  | { ok: true; grantId: string; expiresAt: Date; notified: boolean }
  | { ok: false; error: string };

/**
 * Open a grant.
 *
 * Rate limits are taken INSIDE the roleMutex transaction, not read-then-written
 * around it. Two admin tabs submitting at the same instant would both pass a
 * check-then-act limiter; serialising on the mutex row makes the second one
 * observe the first one's write.
 */
export async function openGrant(params: {
  actor: AuditActor & { userId: string };
  subjectUserId: string;
  category: SupportCategory;
  groups: readonly SupportFieldGroup[];
  reference?: string | null;
}): Promise<OpenGrantResult> {
  const { actor, subjectUserId, category, groups } = params;

  if (groups.length === 0) return { ok: false, error: 'Select at least one field group.' };
  if (!SUPPORT_CATEGORIES.includes(category)) return { ok: false, error: 'Unknown category.' };

  const subject = await prisma.user.findUnique({
    where: { id: subjectUserId },
    select: { id: true, email: true },
  });
  if (!subject) return { ok: false, error: 'No such user.' };

  // An admin opening a grant on themselves is not support, it is a way to make
  // the trail look routine. Denied.
  if (subject.id === actor.userId) {
    return { ok: false, error: 'You cannot open a support grant on your own account.' };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + GRANT_TTL_MINUTES * 60_000);

  let grantId = '';
  try {
    await prisma.$transaction(async (tx) => {
      await tx.appConfig.update({
        where: { id: 'singleton' },
        data: { roleMutex: { increment: 1 } },
        select: { id: true },
      });

      const openNow = await tx.supportGrant.count({
        where: { adminUserId: actor.userId, revokedAt: null, expiresAt: { gt: now } },
      });
      if (openNow > 0) throw new SupportDenied('already-open');

      const lastHour = await tx.supportGrant.count({
        where: {
          adminUserId: actor.userId,
          createdAt: { gt: new Date(now.getTime() - 60 * 60_000) },
        },
      });
      if (lastHour >= MAX_GRANTS_PER_ADMIN_PER_HOUR) throw new SupportDenied('rate-limited');

      const grant = await tx.supportGrant.create({
        data: {
          adminUserId: actor.userId,
          adminEmail: actor.email,
          subjectUserId: subject.id,
          subjectEmail: subject.email,
          category,
          reference: params.reference?.slice(0, 120) ?? null,
          privateNote: encodeGroups(groups),
          expiresAt,
        },
        select: { id: true },
      });
      grantId = grant.id;

      await auditAppend(
        {
          actor,
          action: AUDIT_ACTIONS.SUPPORT_GRANT_OPENED,
          targetType: 'user',
          targetId: subject.id,
          targetLabel: subject.email,
          supportGrantId: grant.id,
          metadata: { category, groups: [...groups], ttlMinutes: GRANT_TTL_MINUTES },
        },
        tx as never,
      );
    });
  } catch (err) {
    if (err instanceof SupportDenied) {
      return {
        ok: false,
        error:
          err.reason === 'already-open'
            ? 'You already have an open support grant. Close it first.'
            : `At most ${MAX_GRANTS_PER_ADMIN_PER_HOUR} grants per hour.`,
      };
    }
    throw err;
  }

  // Notification is attempted synchronously but never blocks the grant: a mail
  // outage that silently disabled support would be worse than a late notice.
  // The failure is recorded and /admin/support renders un-notified grants red.
  let notified = false;
  try {
    const { sendSupportAccessEmail } = await import('@/lib/mailer');
    await sendSupportAccessEmail(subject.email, { category, expiresAt });
    notified = true;
    await prisma.supportGrant.update({ where: { id: grantId }, data: { notifiedAt: new Date() } });
  } catch {
    await prisma.supportGrant.update({
      where: { id: grantId },
      data: { notifyFailedAt: new Date() },
    });
  }

  return { ok: true, grantId, expiresAt, notified };
}

export async function closeGrant(params: {
  actor: AuditActor & { userId: string };
  grantId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const grant = await prisma.supportGrant.findUnique({ where: { id: params.grantId } });
  if (!grant) return { ok: false, error: 'No such grant.' };
  if (grant.adminUserId !== params.actor.userId) return { ok: false, error: 'Not your grant.' };
  if (grant.revokedAt) return { ok: true };

  await prisma.$transaction(async (tx) => {
    await tx.supportGrant.update({
      where: { id: grant.id },
      data: { revokedAt: new Date(), closedBy: params.actor.email },
    });
    await auditAppend(
      {
        actor: params.actor,
        action: AUDIT_ACTIONS.SUPPORT_GRANT_CLOSED,
        targetType: 'user',
        targetId: grant.subjectUserId,
        targetLabel: grant.subjectEmail,
        supportGrantId: grant.id,
        metadata: { readCount: grant.readCount },
      },
      tx as never,
    );
  });

  return { ok: true };
}

/** The admin's currently open grant, if any. Lazily closes an expired one. */
export async function currentGrant(adminUserId: string) {
  const grant = await prisma.supportGrant.findFirst({
    where: { adminUserId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!grant) return null;
  if (grant.expiresAt <= new Date()) return null; // expired: sweep.mjs reaps it
  return grant;
}

/**
 * Every grant ever opened, visible to ALL admins.
 *
 * On a small install the strongest realistic deterrent is not a permission
 * check — it is that the other admin can see what you looked at. privateNote is
 * excluded: it belongs to its author and carries the group encoding.
 */
export async function listGrants(limit = 100) {
  const rows = await prisma.supportGrant.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true,
      adminEmail: true,
      subjectEmail: true,
      category: true,
      reference: true,
      readCount: true,
      expiresAt: true,
      revokedAt: true,
      notifiedAt: true,
      notifyFailedAt: true,
      createdAt: true,
    },
  });
  const now = new Date();
  return rows.map((r) => ({
    ...r,
    live: !r.revokedAt && r.expiresAt > now,
    unnotified: !r.notifiedAt,
  }));
}
